---
name: start-task
description: Start work on a roadmap item or GitHub issue in Project Legal. Use at the beginning of a new piece of work, e.g. "/start-task audit log storage" or "/start-task #14".
---

# Start a task

1. Find the item: look it up in `docs/ROADMAP.md`, or with `gh issue view <n>` if a number was given.
   Restate it in two or three sentences, with what "done" looks like.
2. Read only what the task touches. Use the "Where things are" table in `CLAUDE.md`. If the task
   touches detection, read the relevant part of `docs/PERSONAL_DATA_SPECIFICATION.md`; if it touches
   parsing, `docs/parser-specification.md`.
3. Check the privacy rules in `CLAUDE.md` against the task and name any that apply.
4. Make sure the work is on its own branch off an up-to-date `main` (ask before creating one).
5. Give a short plan (files to change, tests to add) and wait for a go-ahead before editing.
