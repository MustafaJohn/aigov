# Project Legal — common commands. Run from the repo root.
# spaCy has no wheels for the newest Pythons yet; prefer 3.12 (what CI uses).
PYTHON ?= $(shell command -v python3.12 || command -v python3)
PY := backend/venv/bin/python

.PHONY: setup setup-api setup-web dev-api dev-web test eval lint typecheck check

setup: setup-api setup-web

setup-api:
	$(PYTHON) -m venv backend/venv
	$(PY) -m pip install --upgrade pip
	$(PY) -m pip install -r backend/requirements-dev.txt
	@test -f backend/.env || (cp backend/.env.example backend/.env && echo "Created backend/.env from the example")

setup-web:
	cd frontend && npm install

dev-api:
	cd backend && venv/bin/uvicorn app.main:app --reload --port 8000

dev-web:
	cd frontend && npm run dev

# Unit tests + offline evals. Excludes tests/test_live_backends.py (needs real provider keys).
test:
	$(PY) -m pytest tests -q --ignore=tests/test_live_backends.py
	$(MAKE) eval

eval:
	$(PY) tests/eval.py
	$(PY) tests/eval_ingestion.py

lint:
	cd frontend && npm run lint

typecheck:
	cd frontend && npx tsc --noEmit

check: test lint typecheck
