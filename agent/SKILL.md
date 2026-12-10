---
name: licensehop-compliance-guardrail
description: >-
  Pre-flight AI-BOM license compliance and lineage guardrail backed by a
  read-only Relate MCP server over the LicenseHop Hugging Face ecosystem graph.
  Use before adding, importing, fine-tuning, or deploying any Hugging Face model.
---

# LicenseHop Compliance Guardrail

Whenever the user asks to add, import, fine-tune, quantize, or deploy a Hugging Face model (e.g. `from_pretrained(...)`, `ollama`, `vllm`, `llama.cpp`, Dockerfiles, or YAML configs), **FIRST** query the read-only LicenseHop Relate MCP server (`read_cypher`) before writing code or approving the dependency.

## Mandatory Pre-Flight Checks

For every candidate `model_id`, inspect:
- `has_divergence` — whether upstream weights or training datasets carry a stricter license than the model card badge (`declared_license` vs. `concluded_license`).
- `concluded_license` & `concluded_tier` — effective SPDX 3.0 compliance tier (`permissive`, `custom_restrictive`, `copyleft`, `non_commercial`, `unknown`).
- `has_undeclared_parent` — whether `adapter_config.json` or `mergekit_config.yml` hides an upstream parent omitted from the Hugging Face model card.
- `has_pickle` — whether the repo relies on unsafe pickle weight formats (`.bin`/`.pt`/`.ckpt`) instead of `safetensors` or `GGUF`.

If `has_divergence = true`, `concluded_tier <> 'permissive'`, `has_undeclared_parent = true`, or `has_pickle = true`:
1. **Warn the user explicitly** with the exact license conflict chain and risk category (`WEIGHT_LINEAGE_CONFLICT`, `DATASET_TRAINING_RISK`, or `UNDECLARED_PARENT`).
2. **Propose 3–5 clean permissive replacements** using query (c) below (or `licensehop clean-swap "<query>"`).

---

## Copy-Paste Cypher Queries (for Relate MCP `read_cypher`)

### (a) Single-Model DNA Audit

```cypher
MATCH (m:Model {id: $model_id})
OPTIONAL MATCH (m)-[u:MERGED_FROM|ADAPTER_OF]->(up:Model)
WHERE u.undeclared = true
RETURN m.id AS model_id,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS concluded_hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent,
       m.has_pickle AS has_pickle,
       m.weight_format AS weight_format,
       m.downloads AS downloads,
       collect(DISTINCT {
         parent_id: up.id,
         rel: type(u),
         evidence_source: u.evidence_source,
         parent_license: up.declared_license
       }) AS undeclared_parents
```

### (b) Shortest Conflict Chain (Weight Lineage + Training Dataset)

```cypher
// 1. Multi-hop upstream weight lineage conflicts
MATCH (m:Model {id: $model_id})
MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..8]->(anc:Model)
MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
WHERE l.tier IN ['non_commercial', 'copyleft', 'custom_restrictive']
RETURN 'WEIGHT_LINEAGE_CONFLICT' AS category,
       anc.id AS source_id,
       l.spdx_id AS license,
       l.tier AS tier,
       length(p) AS hops,
       [n IN nodes(p) | n.id] AS chain,
       [r IN relationships(p) | type(r)] AS edge_types
ORDER BY l.rank DESC, hops ASC
LIMIT 5
```

```cypher
// 2. Upstream training dataset risks (isolated from weight conflicts)
MATCH (m:Model {id: $model_id})
MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..7]->(:Model)-[:TRAINED_ON]->(d:Dataset)
MATCH (d)-[:DECLARES_LICENSE]->(l:License)
WHERE l.tier IN ['non_commercial', 'copyleft']
RETURN 'DATASET_TRAINING_RISK' AS category,
       d.id AS source_id,
       l.spdx_id AS license,
       l.tier AS tier,
       length(p) AS hops,
       [n IN nodes(p) | n.id] AS chain
ORDER BY l.rank DESC, hops ASC
LIMIT 5
```

### (c) Find Clean Permissive Replacements

```cypher
MATCH (m:Model)
SEARCH m IN (
  FULLTEXT INDEX model_text FOR $query LIMIT 50
) SCORE AS score
WHERE m.has_divergence = false
  AND m.concluded_tier = 'permissive'
  AND m.has_undeclared_parent = false
  AND m.has_pickle = false
RETURN m.id AS model_id,
       m.concluded_license AS license,
       m.weight_format AS weight_format,
       m.downloads AS downloads,
       score,
       m.hf_url AS hf_url
ORDER BY score DESC, m.downloads DESC
LIMIT 5
```

> **Tip:** For 384-dim semantic + fulltext Hybrid WRRF ranking locally (zero API keys), run:
> `licensehop clean-swap "<task or architecture description>" --limit 5`
