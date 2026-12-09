@AGENTS.md

# Frontend (Next.js)

- Next.js 16 / React 19: check `node_modules/next/dist/docs/` before using an API from memory.
- Dev server: `npm run dev` (port 3000, expects the API on :8000).
- Checks: `npm run lint` and `npx tsc --noEmit`.
- `lib/types.ts` mirrors `backend/app/models.py`; change both together.
- `lib/restore.ts` holds the placeholder → original mapping. It must stay client-side: never send it
  to the API, log it, or persist it outside the browser session.
- Test data comes from `lib/syntheticSamples.ts`; don't paste real documents in.
