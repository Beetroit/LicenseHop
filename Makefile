.PHONY: proof test verify-store

proof:
	RELATE_PREVIEW=ontology,hybrid-search .venv/bin/python -m modeldna.proof

test:
	RELATE_PREVIEW=ontology,hybrid-search .venv/bin/pytest -v

verify-store:
	relate info -d ./data/hf-ecosystem.rl
