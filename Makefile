.PHONY: dev-db backend-test engine-test frontend-test e2e lint backup verify-restore docker-build check-secrets

export DJANGO_DEBUG ?= 1
export BRIGATA_TESTING ?= 1

dev-db:
	docker compose up -d db

backend-test:
	cd backend && .venv/bin/pytest

engine-test:
	cd backend && .venv/bin/pytest apps/procurement/tests/test_engine.py -m "" && .venv/bin/pytest -m acceptance

frontend-test:
	cd frontend && npm run lint && npm run typecheck && npm test && npm run build

e2e:
	cd e2e && npx playwright test

lint:
	cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check .
	cd frontend && npm run lint && npm run format:check

backup:
	scripts/backup.sh

verify-restore:
	scripts/verify-restore.sh

docker-build:
	docker build -t brigata:local .

check-secrets:
	scripts/check-secrets.sh
