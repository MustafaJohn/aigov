"""
Smoke test for the private AI tier. Run it from the backend folder AFTER setting the CLOUD_DEEPSEEK_* values,
on your own machine or on Render's shell. It never prints the API key.

    cd backend && python ../scripts/check_private_llm.py [backend-name]     (default: cloud-deepseek)

It switches the DeepSeek backends on for this one process only (their *_ENABLED values are forced to true
here), so you can test an endpoint while the live site still shows the card greyed out. It checks, in order:
  1. the configuration passes the startup safety checks (host allowlist, DeepSeek's own API refused);
  2. the endpoint lists the model you configured (best effort: some endpoints do not offer /models);
  3. a short reply comes back, with reasoning removed and a [PERSON 1] placeholder left intact.
"""
import asyncio
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
for _v in ("CLOUD_DEEPSEEK_ENABLED", "PRIVATE_GPU_DEEPSEEK_ENABLED"):
    os.environ[_v] = "true"                          # this process only
BACKEND = sys.argv[1] if len(sys.argv) > 1 else "cloud-deepseek"

from app.llm.llm_dispatch import DispatchError, get_dispatcher   # noqa: E402


async def main() -> int:
    try:
        backend = get_dispatcher().for_tier("private", BACKEND)
    except (RuntimeError, DispatchError) as exc:
        print(f"FAIL  configuration: {exc}")
        return 1
    cfg = backend.cfg
    print(f"OK    configuration: model={cfg.model!r} region={cfg.region!r}")

    try:
        listed = [m.id async for m in backend._client.models.list()]
        print(f"OK    model listed" if cfg.model in listed else
              f"WARN  {cfg.model!r} not in the endpoint's list; {len(listed)} models listed, e.g. {listed[:5]}")
    except Exception as exc:                      # not every endpoint offers /models
        print(f"SKIP  model list unavailable ({type(exc).__name__})")

    started = time.perf_counter()
    try:
        res = await backend.complete(
            "You summarise legal documents. Keep bracketed placeholders such as [PERSON 1] exactly as written.",
            "Summarise in one sentence: [PERSON 1] says [ORGANISATION 1] has not paid wages since [DATE 1].",
        )
    except DispatchError as exc:
        print(f"FAIL  completion: {exc}")
        return 1
    secs = time.perf_counter() - started
    problems = []
    if "<think" in res.text.lower() or "</think" in res.text.lower():
        problems.append("reasoning tags are still in the answer")
    if "[PERSON 1]" not in res.text:
        problems.append("the [PERSON 1] placeholder was not kept")
    print(f"{'WARN' if problems else 'OK  '}  completion in {secs:.1f}s, tokens={res.total_tokens}: {res.text[:160]!r}")
    for p in problems:
        print(f"      - {p}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
