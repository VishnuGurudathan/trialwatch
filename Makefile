.PHONY: help setup data dev build test e2e lint audit up down lock
PY ?= .venv/bin/python
# On Linux the pipeline containers run as your uid/gid so files they write are yours.
# On macOS (Docker Desktop / Podman machine) the VM maps ownership itself: keep the image's default user.
ifeq ($(shell uname),Linux)
export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)
endif

help:        ## list targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/'

setup:       ## install Python + web dependencies and fetch the DuckDB Parquet extension (checksum-verified)
	python3 -m venv .venv
	.venv/bin/pip install -q --require-hashes --no-deps -r requirements.txt
	.venv/bin/pip install -q pytest ruff
	cd web && npm ci && npm run setup

data:        ## rebuild the dataset: fetch from ClinicalTrials.gov (via TrialMap), then transform to Parquet
	$(PY) -I scripts/fetch_trials.py --limit $${TRIALWATCH_LIMIT:-14000}
	$(PY) -I scripts/transform_data.py

dev:         ## run the app with hot reload on http://localhost:5173
	cd web && npm run dev

build:       ## production build into web/dist
	cd web && npm run build

test:        ## unit tests (web + pipeline) and architecture rules
	cd web && npm run lint:arch && npm test
	$(PY) -m pytest -q tests

e2e:         ## browser tests against the production build with the strict CSP (needs Google Chrome)
	cd web && npm run build
	cd web && (npx vite preview --port 4173 --strictPort & echo $$! > .preview.pid; sleep 3; \
	  TW_URL=http://localhost:4173 npx playwright test; r=$$?; kill $$(cat .preview.pid); exit $$r)

lint:        ## python lint
	$(PY) -m ruff check scripts tests experiments

audit:       ## known-vulnerability scan of web dependencies (also run in CI)
	cd web && npm audit --omit=dev

up:          ## run the hardened web container on http://localhost:8080
	docker compose up --build -d web

down:        ## stop the containers
	docker compose down

lock:        ## regenerate requirements.txt (with hashes) from requirements.in
	uv pip compile requirements.in --generate-hashes --python-version 3.12 -o requirements.txt
