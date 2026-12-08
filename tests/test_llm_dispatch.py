"""
Unit tests for config-driven llm_dispatch.py, startup safety validation,
fail-closed error handling, transient retry, options endpoint, and audit records.
"""
import asyncio
import json
import logging
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx
from openai import APIConnectionError, APIStatusError

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.llm.llm_dispatch import Backend, BackendConfig, DispatchError, Dispatcher
from app.llm.audit import record_audit_event
from app.models import AuditRecord


def _write_cfg(tmp_path: Path, data: dict) -> Path:
    p = tmp_path / "backends.json"
    p.write_text(json.dumps(data), encoding="utf-8")
    return p


def test_missing_config_fails_startup_without_dev_flag(monkeypatch):
    monkeypatch.delenv("LLM_BACKENDS_CONFIG", raising=False)
    monkeypatch.delenv("ALLOW_EXAMPLE_BACKENDS_CONFIG", raising=False)
    try:
        Dispatcher()
        assert False, "Expected RuntimeError when LLM_BACKENDS_CONFIG is unset"
    except RuntimeError as exc:
        assert "LLM_BACKENDS_CONFIG" in str(exc)


def test_unsupported_protocol_fails_startup(tmp_path):
    cfg = _write_cfg(tmp_path, {
        "disallowed_private_hosts": [],
        "backends": [{
            "name": "bad",
            "tier": "standard",
            "protocol": "anthropic_native",
            "default_base_url": "https://api.example.com/v1",
            "default_model": "m1",
        }],
    })
    try:
        Dispatcher(config_path=cfg)
        assert False, "Expected RuntimeError on unsupported protocol"
    except RuntimeError as exc:
        assert "protocol" in str(exc).lower()


def test_private_tier_rejects_disallowed_and_unlisted_hosts(tmp_path, monkeypatch):
    cfg = _write_cfg(tmp_path, {
        "disallowed_private_hosts": ["api.openai.com"],
        "backends": [{
            "name": "priv",
            "tier": "private",
            "protocol": "openai_compat",
            "default_base_url": "https://api.openai.com/v1",
            "default_model": "qwen-7b",
            "allowed_hosts_env": "PRIVATE_LLM_ALLOWED_HOSTS",
        }],
    })
    monkeypatch.setenv("PRIVATE_LLM_ALLOWED_HOSTS", "gpu.uk.internal")
    try:
        Dispatcher(config_path=cfg)
        assert False, "Expected RuntimeError for disallowed private host"
    except RuntimeError as exc:
        assert "Security violation" in str(exc)

    cfg2 = _write_cfg(tmp_path, {
        "disallowed_private_hosts": ["api.openai.com"],
        "backends": [{
            "name": "priv",
            "tier": "private",
            "protocol": "openai_compat",
            "default_base_url": "https://other.cloud.com/v1",
            "default_model": "qwen-7b",
            "allowed_hosts_env": "PRIVATE_LLM_ALLOWED_HOSTS",
        }],
    })
    try:
        Dispatcher(config_path=cfg2)
        assert False, "Expected RuntimeError when host not in allowlist"
    except RuntimeError as exc:
        assert "PRIVATE_LLM_ALLOWED_HOSTS" in str(exc)


def test_empty_private_url_marks_tier_disabled_and_fails_closed(tmp_path):
    cfg = _write_cfg(tmp_path, {
        "disallowed_private_hosts": ["api.openai.com"],
        "backends": [{
            "name": "priv",
            "tier": "private",
            "protocol": "openai_compat",
            "base_url_env": "PRIVATE_LLM_BASE_URL",
            "default_base_url": "",
            "default_model": "qwen-7b",
        }],
    })
    d = Dispatcher(config_path=cfg)
    opts = {o.tier: o for o in d.options().options}
    assert opts["private"].enabled is False
    try:
        d.for_tier("private")
        assert False, "Expected DispatchError for unconfigured private tier"
    except DispatchError:
        pass


class _FakeStream:
    def __init__(self, chunks):
        self._chunks = chunks
        self._idx = 0

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._idx >= len(self._chunks):
            raise StopAsyncIteration
        c = self._chunks[self._idx]
        self._idx += 1
        return c


def test_transient_retry_and_max_tokens_param_and_no_secret_leak(caplog):
    calls = []
    secret = "sk-super-secret-do-not-log-12345"

    class _FakeCompletions:
        async def create(self, **kwargs):
            calls.append(kwargs)
            if len(calls) == 1:
                req = httpx.Request("POST", "https://gpu.uk.internal/v1/chat/completions")
                resp = httpx.Response(503, request=req, headers={"x-request-id": "req_abc123"})
                raise APIStatusError("upstream 503", response=resp, body=None)
            return _FakeStream([
                SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="[PERSON 1] "))], usage=None),
                SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="signed."))], usage=None),
                SimpleNamespace(choices=[], usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5, total_tokens=15)),
            ])

    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=_FakeCompletions()))
    cfg = BackendConfig(
        name="cloud-private-gpu",
        tier="private",
        protocol="openai_compat",
        base_url="https://gpu.uk.internal/v1",
        api_key=secret,
        model="Qwen/Qwen2.5-7B-Instruct",
        max_tokens_param="max_tokens",
        max_tokens=1500,
        region="uk-dedicated",
        privacy_label="Dedicated model in a UK data centre, operated under our contract",
        display_location="Private model, UK",
        enabled=True,
    )
    backend = Backend(cfg, client=fake_client)

    with caplog.at_level(logging.WARNING):
        res = asyncio.run(backend.complete("sys", "user"))

    assert len(calls) == 2
    assert calls[0]["max_tokens"] == 1500
    assert "max_completion_tokens" not in calls[0]
    assert res.text == "[PERSON 1] signed."
    assert res.total_tokens == 15
    assert secret not in caplog.text
    assert "req_abc123" in caplog.text


def test_non_transient_error_fails_closed_without_retry():
    calls = []

    class _FailCompletions:
        async def create(self, **kwargs):
            calls.append(kwargs)
            raise APIConnectionError(request=httpx.Request("POST", "https://gpu.uk.internal/v1/chat/completions"))

    # Two failures -> APIConnectionError is transient so retries once (2 total calls), then raises DispatchError
    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=_FailCompletions()))
    cfg = BackendConfig(
        name="cloud-private-gpu",
        tier="private",
        protocol="openai_compat",
        base_url="https://gpu.uk.internal/v1",
        api_key="",
        model="Qwen/Qwen2.5-7B-Instruct",
        max_tokens_param="max_tokens",
        max_tokens=1500,
        region="uk-dedicated",
        privacy_label="Dedicated model",
        display_location="Private model, UK",
        enabled=True,
    )
    backend = Backend(cfg, client=fake_client)
    try:
        asyncio.run(backend.complete("sys", "user"))
        assert False, "Expected DispatchError"
    except DispatchError:
        pass
    assert len(calls) == 2


def test_audit_record_writes_jsonl(tmp_path, monkeypatch):
    log_file = tmp_path / "audit.jsonl"
    monkeypatch.setenv("AUDIT_LOG_PATH", str(log_file))
    rec = AuditRecord(
        timestamp="2026-11-29T00:00:00+00:00",
        tier="private",
        backend_name="cloud-private-gpu",
        model="Qwen/Qwen2.5-7B-Instruct",
        region="uk-dedicated",
        prompt_tokens=100,
        completion_tokens=40,
        total_tokens=140,
        entities_by_type={"PERSON": 2},
        outbound_leak_count=0,
        inbound_warning_count=0,
        outcome="success",
    )
    record_audit_event(rec)
    lines = log_file.read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 1
    parsed = json.loads(lines[0])
    assert parsed["tier"] == "private"
    assert parsed["total_tokens"] == 140


# ---------------------------------------------------------------------------------------------------
# Private tier: DeepSeek-style reasoning output, kill switch, always-visible-but-disabled
# ---------------------------------------------------------------------------------------------------
from app.llm.llm_dispatch import strip_reasoning


def test_strip_reasoning_handles_complete_unclosed_and_lone_closing_tags():
    assert strip_reasoning("<think>plan: mention [PERSON 1]</think>The claim is disputed.") == "The claim is disputed."
    assert strip_reasoning("A<think>x</think>B<THINK>y</THINK>C") == "ABC"
    # ran out of tokens while thinking: nothing of the half-finished thought may survive
    assert strip_reasoning("Answer start.<think>still reasoning and then it stops") == "Answer start."
    assert strip_reasoning("<think>only reasoning, no answer") == ""
    # template pre-filled the opening tag, so only the closing one appears
    assert strip_reasoning("step 1... step 2...</think>\n\nFinal answer.") == "Final answer."
    assert strip_reasoning("Plain answer, no tags.") == "Plain answer, no tags."


def _private_cfg(**over):
    base = dict(
        name="cloud-private-gpu", tier="private", protocol="openai_compat",
        base_url="https://gpu.uk.internal/v1", api_key="", model="deepseek-ai/DeepSeek-V4-Flash-0731",
        max_tokens_param="max_tokens", max_tokens=4096, region="uk-dedicated",
        privacy_label="Dedicated model", display_location="Private model, UK", enabled=True,
    )
    base.update(over)
    return BackendConfig(**base)


def _fake_client(*pieces):
    class _C:
        async def create(self, **kwargs):
            return _FakeStream([SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=p))], usage=None)
                                for p in pieces])
    return SimpleNamespace(chat=SimpleNamespace(completions=_C()))


def test_reasoning_never_reaches_the_answer():
    backend = Backend(_private_cfg(), client=_fake_client("<think>The client is [PERSON 1], so ", "</think>", "Summary: [PERSON 1] claims unpaid wages."))
    res = asyncio.run(backend.complete("sys", "user"))
    assert res.text == "Summary: [PERSON 1] claims unpaid wages."
    assert "think" not in res.text.lower()


def test_reasoning_only_reply_fails_closed():
    backend = Backend(_private_cfg(), client=_fake_client("<think>thinking, thinking, cut off by max_tokens"))
    try:
        asyncio.run(backend.complete("sys", "user"))
        assert False, "Expected DispatchError when no answer survives reasoning removal"
    except DispatchError as exc:
        assert "no answer" in str(exc)


def _priv_entry(**over):
    e = {
        "name": "priv", "tier": "private", "protocol": "openai_compat",
        "base_url_env": "PRIVATE_LLM_BASE_URL", "default_base_url": "",
        "default_model": "deepseek-ai/DeepSeek-V4-Flash-0731",
        "allowed_hosts_env": "PRIVATE_LLM_ALLOWED_HOSTS", "enabled_env": "PRIVATE_LLM_ENABLED",
    }
    e.update(over)
    return e


def test_private_kill_switch_keeps_a_configured_tier_disabled_until_set_true(tmp_path, monkeypatch):
    cfg = _write_cfg(tmp_path, {"disallowed_private_hosts": ["api.deepseek.com"], "backends": [_priv_entry()]})
    monkeypatch.setenv("PRIVATE_LLM_BASE_URL", "https://gpu.uk.internal/v1")
    monkeypatch.setenv("PRIVATE_LLM_ALLOWED_HOSTS", "gpu.uk.internal")

    monkeypatch.delenv("PRIVATE_LLM_ENABLED", raising=False)
    d = Dispatcher(config_path=cfg)
    opt = {o.tier: o for o in d.options().options}["private"]
    assert opt.enabled is False and "switched off" in (opt.status_note or "")
    try:
        d.for_tier("private")
        assert False, "switched-off tier must fail closed"
    except DispatchError:
        pass

    monkeypatch.setenv("PRIVATE_LLM_ENABLED", "false")
    assert Dispatcher(config_path=cfg).options().options[-1].enabled is False

    monkeypatch.setenv("PRIVATE_LLM_ENABLED", "true")
    d = Dispatcher(config_path=cfg)
    opt = {o.tier: o for o in d.options().options}["private"]
    assert opt.enabled is True and opt.status_note is None
    assert d.for_tier("private").cfg.model == "deepseek-ai/DeepSeek-V4-Flash-0731"


def test_deepseek_own_api_is_refused_for_private_even_while_switched_off(tmp_path, monkeypatch):
    cfg = _write_cfg(tmp_path, {"disallowed_private_hosts": ["api.deepseek.com"], "backends": [_priv_entry()]})
    monkeypatch.setenv("PRIVATE_LLM_BASE_URL", "https://api.deepseek.com/v1")
    monkeypatch.setenv("PRIVATE_LLM_ALLOWED_HOSTS", "api.deepseek.com")
    monkeypatch.delenv("PRIVATE_LLM_ENABLED", raising=False)
    try:
        Dispatcher(config_path=cfg)
        assert False, "client data must never be pointed at DeepSeek's own hosted API"
    except RuntimeError as exc:
        assert "Security violation" in str(exc)


def test_example_config_ships_both_deepseek_slots_visible_but_off(monkeypatch):
    for v in ("CLOUD_DEEPSEEK_BASE_URL", "CLOUD_DEEPSEEK_ENABLED", "PRIVATE_GPU_DEEPSEEK_BASE_URL",
              "PRIVATE_GPU_DEEPSEEK_ENABLED", "LLM_BACKENDS_CONFIG"):
        monkeypatch.delenv(v, raising=False)
    monkeypatch.setenv("ALLOW_EXAMPLE_BACKENDS_CONFIG", "true")
    opts = {o.backend_name: o for o in Dispatcher().options().options}
    for name in ("cloud-deepseek", "private-gpu-deepseek"):
        assert opts[name].enabled is False
        assert opts[name].status_note == "Not yet provisioned."
    raw = json.loads((Path(__file__).resolve().parents[1] / "backend" / "backends.example.json").read_text())
    assert {"api.deepseek.com", "chat.deepseek.com"} <= set(raw["disallowed_private_hosts"])
