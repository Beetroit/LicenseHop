# LicenseHop

**Forensic AI Bill of Materials (AI-BOM) & SPDX 3.0 License Lineage Auditor — powered by Relate v1.4.0 across 3,500 real Hugging Face models with zero database server and zero API keys.**

[![Live WASM Explorer](https://img.shields.io/badge/Live_Demo-Relate_WASM_Explorer-10b981?style=for-the-badge&logo=webassembly&logoColor=white)](https://licensehop.ckellz.dev)
[![Tests](https://img.shields.io/badge/Tests-69_Passing-22c55e?style=for-the-badge)](./tests)
[![Relate](https://img.shields.io/badge/Relate-v1.4.0-6366f1?style=for-the-badge)](https://relatedb.ai/)
[![Zero API Keys](https://img.shields.io/badge/API_Keys-Zero_Required-0ea5e9?style=for-the-badge)](#setup-and-run)

![LicenseHop 4-Hop License Divergence Lineage Graph in Relate WASM](docs/screenshots/lineage-4hop-dag.png)

---

## Use case

Open-weight AI models on Hugging Face routinely advertise permissive badges (`apache-2.0`, `mit`, `cc-by-4.0`) on their model cards while inheriting **Non-Commercial (`cc-by-nc-4.0`)**, **Copyleft (`cc-by-sa-4.0`, `gpl-3.0`)**, or **Custom Restrictive (`gemma`, `llama3`)** obligations 1 to 5 hops upstream through quantizations, fine-tunes, LoRA adapters, and multi-parent merges.

Worse, Hugging Face's built-in "Model Tree" only renders explicitly declared `cardData.base_model` tags — completely missing **undeclared upstream parents** hidden inside repository files like `adapter_config.json` and `mergekit_config.yml`.

**LicenseHop** turns raw Hugging Face metadata and config files into a queryable **SPDX 3.0 AI-BOM lineage graph** that solves four real-world compliance failures:

1. **Declared vs. Concluded License Divergence:** Traverses multi-hop model ancestry (`SHORTEST 1` per ancestor) to compare a model's advertised card badge (`declared_license`) against its inherited obligation (`concluded_license`).
2. **Undeclared Config-File Parent Discovery:** Parses `adapter_config.json` (`base_model_name_or_path`) and `mergekit_config.yml` (`models` / `slices`) to surface hidden parents (`r.undeclared = true`) invisible on the Hugging Face UI.
3. **Strict Risk Separation (`WEIGHT_LINEAGE_CONFLICT` vs. `DATASET_TRAINING_RISK`):** Isolates weight-derivative license conflicts (`FINE_TUNED_FROM`, `MERGED_FROM`, `QUANTIZED_FROM`, `ADAPTER_OF`) from training-data license risks (`TRAINED_ON -> :Dataset`) so legal and ML teams can apply distinct policies.
4. **Ancestry-Clean Replacements ("Clean Swap"):** Combines semantic/full-text retrieval with graph compliance predicates (`has_divergence = false AND concluded_tier = 'permissive' AND has_pickle = false`) to recommend verified drop-in alternatives in milliseconds.

**Relationships that matter:**
- **Weight Lineage (propagates weight-derivative obligations):** `(:Model)-[:FINE_TUNED_FROM]->(:Model)`, `(:Model)-[:MERGED_FROM]->(:Model)`, `(:Model)-[:QUANTIZED_FROM]->(:Model)`, `(:Model)-[:ADAPTER_OF]->(:Model)` — each tagged with `undeclared`, `evidence_source`, and `weight`.
- **Training Data Provenance (isolated dataset risk):** `(:Model)-[:TRAINED_ON]->(:Dataset)`.
- **SPDX 3.0 Governance & Context:** `(:Model|Dataset)-[:DECLARES_LICENSE]->(:License)`, `(:Organization)-[:PUBLISHED]->(:Model)`, `(:Model)-[:CITES_PAPER]->(:Paper)`.

![LicenseHop Undeclared adapter_config.json Parent & Live Cypher 25 Playground](docs/screenshots/undeclared-adapter-cypher.png)

---

## How it uses Relate

- **Mode: single file** (`./data/hf-ecosystem.rl`, 20.5 MB Parquet-backed `.rl` bundle committed directly in Git; plus in-memory `:memory:` inside `@relate/relate-wasm` in the browser).
- **Why this mode:** An AI Bill of Materials must be portable, diffable, reproducible, and auditable without provisioning a database cluster. Relate's single-file `.rl` bundle lets CI pipelines (`licensehop scan-repo`), local CLIs (`make proof`), and AI coding agents (`relate serve --mcp stdio --read-only`) open the exact same 5,908-node graph strictly read-only — or query it **zero-clone** straight from GitHub raw URLs via `relate serve --database :memory: --load <url> --read-only`.
- **What the graph models:** 5 node labels (`Model`, `Dataset`, `License`, `Organization`, `Paper`), 8 relationship types, 5 uniqueness constraints, a 384-dim `BAAI/bge-small-en-v1.5` vector index (`model_embedding`) with inline compliance filters, a BM25 full-text index (`model_text`), and the formal SPDX-3.0 Ontology Graph Spec 1.1.0 stored inside the database via `CALL db.ontology.set($yaml)`.

```mermaid
flowchart LR
    Org[":Organization\n(name, hf_url)"] -->|PUBLISHED| M[":Model\n(id, declared_license, concluded_license,\nhas_divergence, has_undeclared_parent,\nhas_pickle, embedding[384])"]
    M -->|"FINE_TUNED_FROM\nMERGED_FROM\nQUANTIZED_FROM\nADAPTER_OF\n{undeclared, evidence_source}"| Anc[":Model\n(Upstream Ancestor)"]
    M -->|TRAINED_ON| D[":Dataset\n(id, declared_license)"]
    M -->|DECLARES_LICENSE| L[":License\n(spdx_id, tier, rank 1..5,\ncommercial_ok)"]
    D -->|DECLARES_LICENSE| L
    M -->|CITES_PAPER| P[":Paper\n(arxiv_id, url)"]
```

### All 6 Relate v1.4.0 Surfaces Used

| Relate Surface | Where It Lives | What It Powers |
| :--- | :--- | :--- |
| **Single-File `.rl` Store** | [data/hf-ecosystem.rl](data/hf-ecosystem.rl) | 5,908 nodes, 15,082 relationships, 7 indexes, 5 constraints in 20.5 MB — opened `--read-only` across CLI, tests, and CI |
| **Stored Graph Ontology** | [data/ontology.yaml](data/ontology.yaml) & [src/licensehop/ontology.py](src/licensehop/ontology.py) | SPDX-3.0 Ontology Graph Spec 1.1.0 stored inside `.rl` via `db.ontology.set` and verified via `db.ontology.get('yaml')` |
| **Hybrid Search (`COMBINE ... USING WRRF`)** | [src/licensehop/queries.py](src/licensehop/queries.py) | Local 384-dim `BAAI/bge-small-en-v1.5` vector + BM25 full-text search fused with compliance graph filters (`0/5` tainted swaps) |
| **First-Class Relate Extension** | [extensions/licensehop/](extensions/licensehop/) | Zero-dependency Python MCP extension (`relate run licensehop`) that traces any live HF model + config files into a `.rl` store |
| **Read-Only MCP Agent Guardrail** | [agent/mcp-config.json](agent/mcp-config.json) & [agent/SKILL.md](agent/SKILL.md) | Drops into Claude Code / Cursor / Antigravity (`write_cypher` disabled; `CREATE` writes verified refused in `tests/test_mcp_and_extension.py`) |
| **Zero-Server Browser WASM** | [web/](web/) ([Live Explorer](https://licensehop.ckellz.dev)) | `@relate/relate-wasm` (`1.4.0`) in a Module Web Worker hydrating 3,500 models + live HF scanning + Cypher 25 Playground |

---

## Verified Real-World Findings (From 3,500 Real Hugging Face Models)

Every finding below is extracted from public Hugging Face Hub metadata and repository config files, pinned to its exact crawled commit SHA, and reproducible offline via `make proof` or `licensehop audit <repo_id>`:

| Model (Click to Verify on HF) | Pinned Commit | 30d Downloads | Declared Badge | Concluded Obligation | Risk Category & Evidence |
| :--- | :---: | ---: | :--- | :--- | :--- |
| [mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF](https://huggingface.co/mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF) | `356e9efce9ec` | 2,808 | `apache-2.0` | `cc-by-nc-4.0` (`non_commercial`) | **WEIGHT_LINEAGE_CONFLICT (4 hops)** via [nbeerbower/Lyra-Gutenberg-mistral-nemo-12B](https://huggingface.co/nbeerbower/Lyra-Gutenberg-mistral-nemo-12B) |
| [Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF](https://huggingface.co/Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF) | `c1d826d73831` | 601,296 | `apache-2.0` | `cc-by-nc-4.0` (`non_commercial`) | **WEIGHT_LINEAGE_CONFLICT (1 hop)** via [ConwayResearch/Underdog-Saluki-27B-1.0](https://huggingface.co/ConwayResearch/Underdog-Saluki-27B-1.0) |
| [DavidAU/L3-DARKEST-PLANET-16.5B-GGUF](https://huggingface.co/DavidAU/L3-DARKEST-PLANET-16.5B-GGUF) | `cf2a9338a391` | 3,112 | `apache-2.0` | `cc-by-nc-4.0` (`non_commercial`) | **WEIGHT_LINEAGE_CONFLICT (2 hops)** via [NeverSleep/Llama-3-Lumimaid-8B-v0.1-OAS](https://huggingface.co/NeverSleep/Llama-3-Lumimaid-8B-v0.1-OAS) |
| [mshojaei77/gemma-3-4b-persian-v0](https://huggingface.co/mshojaei77/gemma-3-4b-persian-v0) | `87b82af2381c` | 1,123 | `apache-2.0` | `gemma` (`custom_restrictive`) | **UNDECLARED_PARENT (`adapter_config.json`)** -> [unsloth/gemma-3-4b-it-unsloth-bnb-4bit](https://huggingface.co/unsloth/gemma-3-4b-it-unsloth-bnb-4bit) |
| [paloalma/Le_Triomphant-ECE-TW3](https://huggingface.co/paloalma/Le_Triomphant-ECE-TW3) | `f72399253bb3` | 18,279 | `apache-2.0` | `other` (`unknown`) | **UNDECLARED_PARENT (`mergekit_config.yml`)** -> [MTSAIR/MultiVerse_70B](https://huggingface.co/MTSAIR/MultiVerse_70B) |
| [Bingsu/adetailer](https://huggingface.co/Bingsu/adetailer) | `53cc19de3820` | 7,797,480 | `apache-2.0` | `cc-by-nc-nd-4.0` (`non_commercial`) | **DATASET_TRAINING_RISK (1 hop)** via [wider_face](https://huggingface.co/datasets/wider_face) |
| [HuggingFaceTB/SmolVLM2-500M-Video-Instruct](https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct) | `4cde9d208e19` | 1,651,021 | `apache-2.0` | `cc-by-nc-4.0` (`non_commercial`) | **DATASET_TRAINING_RISK (1 hop)** via [ShareGPT4Video/ShareGPT4Video](https://huggingface.co/datasets/ShareGPT4Video/ShareGPT4Video) |
| [OpenGVLab/InternVL2-1B](https://huggingface.co/OpenGVLab/InternVL2-1B) | `0d75ccd166b1` | 1,066,390 | `mit` | `cc-by-nc-sa-4.0` (`non_commercial`) | **DATASET_TRAINING_RISK (2 hops)** via [wanng/wukong100m](https://huggingface.co/datasets/wanng/wukong100m) |

### Zero-API-Key A/B Benchmark Summary (`make proof`)

| Proof Benchmark | Flat Baseline | Relate v1.4.0 Graph / Hybrid | Latency |
| :--- | :--- | :--- | ---: |
| **Proof 1 — Multi-Hop Weight Conflicts** | `0/3` (0%) caught by card badges | **`3/3` (100%)** caught with exact hop chains | `2.0–21.5 ms` |
| **Proof 2 — Undeclared Config-File Parents** | Invisible on HF Model Tree | **36 models** recovered (`adapter_config.json`, `mergekit_config.yml`) | `1.3–5.0 ms` |
| **Proof 3 — Training Dataset Risk Separation** | Conflated or missed | Cleanly isolated `DATASET_TRAINING_RISK` top-5 | **`8.3 ms`** |
| **Proof 4 — Clean Swap Search (3 queries)** | `1/5`, `3/5`, `3/5` tainted in flat vector top-5 | **`0/5`, `0/5`, `0/5` tainted** via Hybrid WRRF + graph filters | `203–220 ms` |

Full clickable audit report: [data/findings-report.md](data/findings-report.md).

---

## Setup and run

### Prerequisites
- **Browser Explorer / Zero-Clone MCP:** None beyond a browser (or `relate` CLI v1.4.0: `curl -sSfL https://relatedb.ai/install.sh | bash`).
- **Local CLI, Proofs & Tests:** Python `>=3.10`, [`uv`](https://docs.astral.sh/uv/), and `relate` v1.4.0.
- **Local Web Dev:** Node.js `>=20`.

### 1) Zero-Install Browser WASM Explorer (<5 seconds)
Open **[https://licensehop.ckellz.dev](https://licensehop.ckellz.dev)** — loads Relate WASM (`1.4.0`) in a Web Worker, hydrates all 3,500 real Hugging Face models in-browser, lets you scan **any** live Hugging Face repo ID on demand, and runs live Cypher 25 queries with zero backend server.

### 2) Zero-Clone Relate MCP Guardrail (1 command)
Query the committed `.rl` store directly over MCP without even cloning the repo (also pre-configured in [agent/mcp-config.json](agent/mcp-config.json) with drop-in agent instructions in [agent/SKILL.md](agent/SKILL.md)):

```bash
RELATE_PREVIEW=ontology,hybrid-search relate serve --mcp stdio \
  --database :memory: \
  --load https://raw.githubusercontent.com/Beetroit/LicenseHop/main/data/hf-ecosystem.rl \
  --read-only
```

### 3) Local Clone — Verify Store, Proofs & 69 Tests (<60 seconds)
```bash
git clone https://github.com/Beetroit/LicenseHop.git
cd LicenseHop
uv sync

make verify-store   # Inspect single-file .rl store (5,908 nodes, 15,082 edges, 7 indexes)
make proof          # Run all 4 zero-API-key A/B benchmarks
make test           # Run all 69 tests (SPDX classifier + Relate store + live read-only MCP + extension check)
```

### 4) Install & Run the First-Class Relate Extension (`relate run licensehop`)
Zero third-party dependencies (Python stdlib only) — recursively crawls any Hugging Face model + `adapter_config.json` / `mergekit_config.yml` + dataset licenses directly into a Relate store:

```bash
relate extension check ./extensions/licensehop
relate extension install licensehop --from ./extensions/licensehop --force
relate run licensehop --model mshojaei77/gemma-3-4b-persian-v0 --database /tmp/audit.rl
```

### 5) CI Gate Demo (`licensehop scan-repo`)
Automated in [.github/workflows/ai-bom-gate.yml](.github/workflows/ai-bom-gate.yml):

```bash
# Clean permissive models (Qwen3-4B-Instruct-2507, BAAI/bge-small-en-v1.5) -> exits 0
uv run licensehop scan-repo examples/clean_app.py --fail-on-divergence

# Tainted models (Underdog-Saluki-27B GGUF + gemma-3-4b-persian-v0) -> blocked, exits 1
uv run licensehop scan-repo examples/tainted_app.py --fail-on-divergence
```

### 6) Local Web Dev
```bash
cd web && npm install
cd .. && make web
```

---

## Where the data lives

- `./data/hf-ecosystem.rl` — Committed single-file Relate v1.4.0 store (`20.5 MB`, `5,908` nodes, `15,082` relationships, `7` indexes including 384-dim `BAAI/bge-small-en-v1.5` vectors, `5` constraints, and stored SPDX-3.0 ontology).
- `./data/ontology.yaml` — Canonical Ontology Graph Spec 1.1.0 schema (also stored directly inside `hf-ecosystem.rl` via `CALL db.ontology.set($yaml)`).
- `./data/findings-report.md` — Clickable real-world audit log covering top divergences and undeclared config-file parents.
- `./web/public/seed-graph.json` — Exported `4.09 MB` static JSON seed hydrated by `@relate/relate-wasm` in the browser Web Worker.
- `./extensions/licensehop/licensehop.py` — Standalone stdlib Relate extension for live recursive Hugging Face lineage crawling and in-graph license propagation on any model repo (the initial 3,500-model ecosystem snapshot and 384-dim embeddings were generated offline via Hugging Face Hub API + local FastEmbed and committed into `./data/hf-ecosystem.rl` and `./web/public/seed-graph.json`).

---

## Data Provenance & Notes

- **Public Metadata Only:** All model, dataset, license, and config-file records (`cardData`, `tags`, `adapter_config.json`, `mergekit_config.yml`) come exclusively from public Hugging Face Hub API endpoints with pinned repository commit SHAs and clickable verification links.
- **Not Legal Advice:** Every audit output in LicenseHop is an objective, deterministic metadata comparison between a repository's declared license badge and its upstream graph lineage under SPDX 3.0 AI-BOM conventions. It is an engineering triage tool, not formal legal counsel.
- **AI-Assisted Development Disclosure:** In accordance with hackathon guidelines, portions of the implementation, Cypher query optimization, test scaffolding, and UI components were built with AI coding assistance and independently verified end-to-end against live Relate v1.4.0 CLI, Relate WASM, and Hugging Face Hub data.
