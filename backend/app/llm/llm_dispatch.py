"""
Config-driven, fail-closed LLM dispatcher supporting standard cloud APIs and
private self-hosted OpenAI-compatible GPU endpoints.
"""
import asyncio
import json
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional
from urllib.parse import urlparse

from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI, Timeout

from app.models import AIOptionInfo, AIOptionsResponse

logger = logging.getLogger("aigov.llm.dispatch")

_TRANSIENT_STATUS_CODES = {429, 502, 503}
_SUPPORTED_PROTOCOLS = {"openai_compat"}
_SUPPORTED_MAX_TOKEN_PARAMS = {"max_tokens", "max_completion_tokens"}


class DispatchError(Exception):
    """Fail-closed dispatch error. Never includes secrets or client text."""


_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


def strip_reasoning(text: str) -> str:
    """
    Remove a reasoning model's visible chain of thought, keeping only the answer.

    DeepSeek-style models can emit their reasoning inline as <think>...</think>. That is scratch work, not
    the answer: it must not reach the lawyer or be treated as the response. Three shapes are handled:
      1. complete <think>...</think> blocks anywhere: removed;
      2. an opening <think> that never closes (the model ran out of tokens while thinking): everything from
         the tag on is dropped, so a half-finished thought is never shown as an answer;
      3. a lone closing </think> (some chat templates pre-fill the opening tag): the reasoning before it goes.
    """
    out = _THINK_BLOCK.sub("", text)
    low = out.lower()
    open_at = low.find("<think>")
    if open_at != -1:
        out = out[:open_at]
        low = out.lower()
    close_at = low.rfind("</think>")
    if close_at != -1:
        out = out[close_at + len("</think>"):]
    return out.strip()


@dataclass(frozen=True)
class BackendConfig:
    name: str
    tier: str
    protocol: str
    base_url: str
    api_key: str
    model: str
    max_tokens_param: str
    max_tokens: int
    region: str
    privacy_label: str
    display_location: str
    enabled: bool
    label: str = ""
    strip_reasoning: bool = True     # drop <think>...</think> from the answer (reasoning models)
    status_note: str = ""            # why a disabled backend is disabled, shown in the UI; empty when enabled


@dataclass
class DispatchResult:
    text: str
    backend_name: str
    model: str
    region: str
    display_location: str
    prompt_tokens: Optional[int] = None
    completion_tokens: Optional[int] = None
    total_tokens: Optional[int] = None


def _extract_request_id(exc: Exception) -> str:
    resp = getattr(exc, "response", None)
    if resp is not None and hasattr(resp, "headers"):
        return resp.headers.get("x-request-id", "none")
    return "none"


def _is_transient(exc: Exception) -> bool:
    if isinstance(exc, (APIConnectionError, APITimeoutError)):
        return True
    if isinstance(exc, APIStatusError):
        return getattr(exc, "status_code", None) in _TRANSIENT_STATUS_CODES
    return False


class Backend:
    """Single OpenAI-compatible LLM backend with separate connect/read timeouts."""

    def __init__(self, cfg: BackendConfig, client: Optional[AsyncOpenAI] = None) -> None:
        self.cfg = cfg
        self.last_usage: Dict[str, Optional[int]] = {
            "prompt_tokens": None,
            "completion_tokens": None,
            "total_tokens": None,
        }
        if client is not None:
            self._client = client
        else:
            timeout = Timeout(connect=5.0, read=120.0, write=15.0, pool=5.0)
            self._client = AsyncOpenAI(
                base_url=cfg.base_url,
                api_key=cfg.api_key or "not-required",
                timeout=timeout,
                max_retries=0,
            )

    async def stream(self, system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
        """Stream assistant text deltas and record token usage on completion."""
        self.last_usage = {"prompt_tokens": None, "completion_tokens": None, "total_tokens": None}
        kwargs: Dict[str, Any] = {
            "model": self.cfg.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
            "stream": True,
            "stream_options": {"include_usage": True},
            self.cfg.max_tokens_param: self.cfg.max_tokens,
        }
        response = await self._client.chat.completions.create(**kwargs)
        async for chunk in response:
            usage = getattr(chunk, "usage", None)
            if usage is not None:
                self.last_usage = {
                    "prompt_tokens": getattr(usage, "prompt_tokens", None),
                    "completion_tokens": getattr(usage, "completion_tokens", None),
                    "total_tokens": getattr(usage, "total_tokens", None),
                }
            choices = getattr(chunk, "choices", None) or []
            if choices:
                delta = getattr(choices[0], "delta", None)
                content = getattr(delta, "content", None) if delta is not None else None
                if content:
                    yield content

    async def complete(self, system_prompt: str, user_prompt: str) -> DispatchResult:
        """
        Collect full response server-side so GuardEngine.check_inbound can screen
        the complete text before returning. Retries the same backend once on transient errors.
        """
        last_exc: Optional[Exception] = None
        for attempt in range(2):
            try:
                parts: List[str] = []
                async for piece in self.stream(system_prompt, user_prompt):
                    parts.append(piece)
                text = "".join(parts)
                if self.cfg.strip_reasoning:
                    text = strip_reasoning(text)
                if not text.strip():
                    # nothing usable came back (empty, or only reasoning that was cut off): fail closed
                    raise DispatchError(f"Backend '{self.cfg.name}' returned no answer.")
                return DispatchResult(
                    text=text,
                    backend_name=self.cfg.name,
                    model=self.cfg.model,
                    region=self.cfg.region,
                    display_location=self.cfg.display_location,
                    prompt_tokens=self.last_usage["prompt_tokens"],
                    completion_tokens=self.last_usage["completion_tokens"],
                    total_tokens=self.last_usage["total_tokens"],
                )
            except DispatchError:
                raise
            except Exception as exc:
                last_exc = exc
                status = getattr(exc, "status_code", None)
                req_id = _extract_request_id(exc)
                logger.warning(
                    "Backend %s (tier=%s, attempt=%d) failed: type=%s status=%s request_id=%s",
                    self.cfg.name,
                    self.cfg.tier,
                    attempt + 1,
                    type(exc).__name__,
                    status,
                    req_id,
                )
                if attempt == 0 and _is_transient(exc):
                    await asyncio.sleep(1.0)
                    continue
                raise DispatchError(f"Backend '{self.cfg.name}' failed ({type(exc).__name__}).") from None
        raise DispatchError(f"Backend '{self.cfg.name}' failed ({type(last_exc).__name__}).")


def _resolve_env_or_default(entry: Dict[str, Any], key: str, default_key: str) -> str:
    env_name = entry.get(key, "")
    if env_name:
        val = os.getenv(env_name, "").strip()
        if val:
            return val
    return str(entry.get(default_key, "")).strip()


class Dispatcher:
    """Singleton tier-to-backend router with startup isolation checks."""

    def __init__(self, config_path: Optional[Path] = None) -> None:
        resolved = self._resolve_config_path(config_path)
        raw = json.loads(resolved.read_text(encoding="utf-8"))
        disallowed_hosts = {h.strip().lower() for h in raw.get("disallowed_private_hosts", []) if h.strip()}

        self._backends: List[Backend] = []
        self._by_name: Dict[str, Backend] = {}
        for entry in raw.get("backends", []):
            cfg = self._build_and_validate(entry, disallowed_hosts)
            if cfg.name in self._by_name:
                raise RuntimeError(f"Duplicate backend configured with name '{cfg.name}'.")
            backend = Backend(cfg)
            self._backends.append(backend)
            self._by_name[cfg.name] = backend

    @staticmethod
    def _resolve_config_path(config_path: Optional[Path]) -> Path:
        if config_path is not None:
            if not config_path.exists():
                raise RuntimeError(f"LLM backends config file not found: {config_path}")
            return config_path
        env_path = os.getenv("LLM_BACKENDS_CONFIG", "").strip()
        if env_path:
            p = Path(env_path)
            if not p.exists():
                raise RuntimeError(f"LLM_BACKENDS_CONFIG file not found: {p}")
            return p
        if os.getenv("ALLOW_EXAMPLE_BACKENDS_CONFIG", "").strip().lower() == "true":
            example = Path(__file__).resolve().parents[2] / "backends.example.json"
            if not example.exists():
                raise RuntimeError(f"Example backends config not found: {example}")
            return example
        raise RuntimeError(
            "LLM_BACKENDS_CONFIG is required. Set LLM_BACKENDS_CONFIG or "
            "ALLOW_EXAMPLE_BACKENDS_CONFIG=true for local development."
        )

    @staticmethod
    def _build_and_validate(entry: Dict[str, Any], disallowed_hosts: set[str]) -> BackendConfig:
        name = entry["name"]
        tier = entry["tier"]
        protocol = entry.get("protocol", "openai_compat")
        if protocol not in _SUPPORTED_PROTOCOLS:
            raise RuntimeError(f"Unsupported protocol '{protocol}' for backend '{name}'.")

        max_tokens_param = entry.get("max_tokens_param", "max_tokens")
        if max_tokens_param not in _SUPPORTED_MAX_TOKEN_PARAMS:
            raise RuntimeError(f"Unsupported max_tokens_param '{max_tokens_param}' for backend '{name}'.")

        base_url = _resolve_env_or_default(entry, "base_url_env", "default_base_url")
        model = _resolve_env_or_default(entry, "model_env", "default_model")
        api_key_env = entry.get("api_key_env", "")
        api_key = os.getenv(api_key_env, "").strip() if api_key_env else ""

        # Empty base_url explicitly means unconfigured (unavailable), not a startup crash.
        # An optional kill switch (enabled_env) keeps a fully configured backend OFF until someone sets it to
        # "true", so an endpoint can be provisioned and tested without lawyers being able to select it.
        enabled_env = entry.get("enabled_env", "")
        switched_off = bool(enabled_env) and os.getenv(enabled_env, "").strip().lower() != "true"
        enabled = bool(base_url) and not switched_off
        if tier == "standard" and not api_key:
            enabled = False

        status_note = ""
        if not enabled:
            if not base_url:
                status_note = entry.get("status_note") or "Not yet provisioned."
            elif switched_off:
                status_note = entry.get("status_note_off") or "Installed but switched off until approved."
            else:
                status_note = "Not configured."

        # Validate the host whenever one is set, even while switched off, so a bad address is caught at
        # startup and not on the day the switch is flipped.
        if tier == "private" and base_url:
            host = (urlparse(base_url).hostname or "").lower()
            if not host or host in disallowed_hosts:
                raise RuntimeError(
                    f"Security violation: private backend '{name}' cannot target host '{host}'."
                )
            allowed_env = entry.get("allowed_hosts_env", "PRIVATE_LLM_ALLOWED_HOSTS")
            raw_allowed = os.getenv(allowed_env, "").strip()
            if not raw_allowed:
                raise RuntimeError(
                    f"Security violation: {allowed_env} must be set when private backend '{name}' is enabled."
                )
            allowed_hosts = {h.strip().lower() for h in raw_allowed.split(",") if h.strip()}
            if host not in allowed_hosts:
                raise RuntimeError(
                    f"Security violation: private backend host '{host}' is not in {allowed_env}."
                )

        default_label = "Private Cloud Model" if tier == "private" else "Cloud AI"
        return BackendConfig(
            name=name,
            tier=tier,
            protocol=protocol,
            base_url=base_url,
            api_key=api_key,
            model=model,
            max_tokens_param=max_tokens_param,
            max_tokens=int(entry.get("max_tokens", 2000)),
            region=entry.get("region", "unknown"),
            privacy_label=entry.get("privacy_label", tier),
            display_location=entry.get("display_location", tier),
            enabled=enabled,
            label=entry.get("label", default_label),
            strip_reasoning=bool(entry.get("strip_reasoning", True)),
            status_note=status_note,
        )

    def for_tier(self, tier: str, backend_name: Optional[str] = None) -> Backend:
        """Return the matching enabled backend for `tier` (and optional `backend_name`), failing closed."""
        if backend_name:
            backend = self._by_name.get(backend_name)
            if backend is None or backend.cfg.tier != tier or not backend.cfg.enabled:
                raise DispatchError(f"The requested AI service '{backend_name}' is not configured or unavailable.")
            return backend
        for backend in self._backends:
            if backend.cfg.tier == tier and backend.cfg.enabled:
                return backend
        raise DispatchError(f"The {tier} AI service is not configured or unavailable.")

    def options(self) -> AIOptionsResponse:
        allow_client = os.getenv("ALLOW_CLIENT_TIER_SELECTION", "true").strip().lower() == "true"
        opts: List[AIOptionInfo] = [
            AIOptionInfo(
                tier="demo",
                backend_name="demo-local",
                enabled=True,
                label="Instant Demo",
                privacy_label="Offline simulated legal briefing (no external AI call)",
                region="local-sim",
                display_location="Offline Demo",
            )
        ]
        for b in self._backends:
            opts.append(
                AIOptionInfo(
                    tier=b.cfg.tier,
                    backend_name=b.cfg.name,
                    enabled=b.cfg.enabled,
                    label=b.cfg.label or ("Private Cloud Model" if b.cfg.tier == "private" else "Cloud AI"),
                    privacy_label=b.cfg.privacy_label,
                    region=b.cfg.region,
                    display_location=b.cfg.display_location,
                    status_note=None if b.cfg.enabled else (b.cfg.status_note or None),
                )
            )
        return AIOptionsResponse(allow_client_tier_selection=allow_client, options=opts)


_dispatcher: Optional[Dispatcher] = None


def get_dispatcher() -> Dispatcher:
    global _dispatcher
    if _dispatcher is None:
        _dispatcher = Dispatcher()
    return _dispatcher
