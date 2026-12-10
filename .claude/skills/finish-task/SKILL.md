---
name: finish-task
description: Wrap up a change in Project Legal - run the checks, review the diff against the privacy rules, and write the CHANGELOG entry. Use when a change is believed done, e.g. "/finish-task".
---

# Finish a task

1. Run `make test`. If anything under `frontend/` changed, run `make check`. Report failures with
   their output; don't call the task done while they fail (pre-existing failures listed under
   "Known issues" in `CLAUDE.md` are the only exception, and say so).
2. Review `git diff main...HEAD` plus uncommitted changes against the privacy rules in `CLAUDE.md`:
   - any new path to an LLM that skips `GuardEngine.check_outbound`?
   - any log, audit record or exception that could contain document text, prompts or names?
   - any hard-coded person names in detection?
   - any fallback that sends data when something fails?
   - `backend/app/models.py` and `frontend/lib/types.ts` still in step?
   Report each as OK or as a finding with file and line.
3. If the detector changed, confirm a regression case was added and `tests/eval.py` recall did not drop.
4. Add an entry at the top of `CHANGELOG.md` in the existing format:
   `## [YYYY-MM-DD] - <title> (<author>)` then **Decision**, **Reason**, **Key Changes**,
   **Verification** (the actual commands run and their results).
5. If something you learned would help the next session, propose a one-line addition to `CLAUDE.md`.
6. Don't commit or push unless asked; offer to.
