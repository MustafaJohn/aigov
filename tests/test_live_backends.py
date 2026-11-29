"""
Opt-in live backend evaluation for placeholder preservation.
Run manually with: RUN_LIVE_BACKEND_EVAL=1 python tests/test_live_backends.py
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.llm.client import execute_llm_summary
from app.models import SummarizeRequest

SAMPLE_MASKED_DOC = (
    "MEMORANDUM\n"
    "Client: [PERSON 1] (NI: [NI NUMBER 1])\n"
    "Counterparty: [ORG 1]\n"
    "Summary: [PERSON 1] claims £25,000 from [ORG 1] under contract [REF 1]."
)


async def run_live():
    for tier in ("standard", "private"):
        req = SummarizeRequest(
            tier=tier,
            protected_text=SAMPLE_MASKED_DOC,
            instructions="Summarise the dispute and keep all placeholders intact.",
        )
        resp, _ = await execute_llm_summary(req)
        if not resp.success:
            print(f"[{tier}] SKIPPED / ERROR: {resp.error}")
            continue
        missing = [p for p in ("[PERSON 1]", "[ORG 1]", "[REF 1]") if p not in resp.summary]
        assert not missing, f"[{tier}] Altered/dropped placeholders: {missing}\nOutput:\n{resp.summary}"
        print(f"[{tier}] PASS: All placeholders preserved by {resp.model} ({resp.display_location}).")


if __name__ == "__main__":
    if os.getenv("RUN_LIVE_BACKEND_EVAL") != "1":
        print("Skipped (set RUN_LIVE_BACKEND_EVAL=1 to run live backend placeholder checks).")
    else:
        asyncio.run(run_live())
