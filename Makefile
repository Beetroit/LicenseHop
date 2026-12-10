.PHONY: proof test verify-store web web-build

proof:
	RELATE_PREVIEW=ontology,hybrid-search .venv/bin/python -m licensehop.proof

test:
	RELATE_PREVIEW=ontology,hybrid-search .venv/bin/pytest -v

verify-store:
	relate info -d ./data/hf-ecosystem.rl

web:
	cd web && npm run dev

web-build:
	cd web && npm run build
