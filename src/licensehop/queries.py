"""Read-only Relate Cypher 25 queries for LicenseHop lineage auditing and clean-swap search."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

os.environ.setdefault("RELATE_PREVIEW", "ontology,hybrid-search")

import relate
from fastembed import TextEmbedding

DEFAULT_DB_PATH = Path("data/hf-ecosystem.rl")
EMBEDDING_MODEL_NAME = "BAAI/bge-small-en-v1.5"
EMBEDDING_DIM = 384

_FULLTEXT_TOKEN_RE = re.compile(r"[A-Za-z0-9._]+")


def ensure_relate_preview() -> None:
    """Ensure RELATE_PREVIEW enables ontology and hybrid-search before connecting."""
    existing = os.environ.get("RELATE_PREVIEW", "")
    tokens = [t.strip() for t in existing.split(",") if t.strip()]
    for required in ("ontology", "hybrid-search"):
        if required not in tokens:
            tokens.append(required)
    os.environ["RELATE_PREVIEW"] = ",".join(tokens)


def connect_readonly(db_path: str | Path = DEFAULT_DB_PATH) -> relate.Connection:
    """Open a Relate store strictly in read-only mode with preview features enabled."""
    ensure_relate_preview()
    return relate.connect(str(db_path), read_only=True)


@lru_cache(maxsize=1)
def get_embedder() -> TextEmbedding:
    """Return a cached local FastEmbed TextEmbedding instance (zero API keys)."""
    return TextEmbedding(EMBEDDING_MODEL_NAME)


def embed_query(query_text: str) -> list[float]:
    """Compute a 384-dim BAAI/bge-small-en-v1.5 query embedding."""
    vectors = list(get_embedder().embed([query_text]))
    return [float(x) for x in vectors[0].tolist()]


def sanitize_fulltext_query(query_text: str) -> str:
    """Sanitize free text into safe fulltext query tokens."""
    tokens = _FULLTEXT_TOKEN_RE.findall(query_text)
    return " ".join(tokens) if tokens else "model"


@dataclass(frozen=True, slots=True)
class WeightLineageConflict:
    ancestor_id: str
    ancestor_license: str
    ancestor_tier: str
    ancestor_rank: int
    hops: int
    chain: list[str]
    edge_types: list[str]
    hf_url: str
    category: str = "WEIGHT_LINEAGE_CONFLICT"

    def to_dict(self) -> dict[str, str | int | list[str]]:
        return {
            "category": self.category,
            "ancestor_id": self.ancestor_id,
            "ancestor_license": self.ancestor_license,
            "ancestor_tier": self.ancestor_tier,
            "ancestor_rank": self.ancestor_rank,
            "hops": self.hops,
            "chain": self.chain,
            "edge_types": self.edge_types,
            "hf_url": self.hf_url,
        }


@dataclass(frozen=True, slots=True)
class DatasetTrainingRisk:
    dataset_id: str
    dataset_license: str
    dataset_tier: str
    dataset_rank: int
    hops: int
    chain: list[str]
    hf_url: str
    category: str = "DATASET_TRAINING_RISK"

    def to_dict(self) -> dict[str, str | int | list[str]]:
        return {
            "category": self.category,
            "dataset_id": self.dataset_id,
            "dataset_license": self.dataset_license,
            "dataset_tier": self.dataset_tier,
            "dataset_rank": self.dataset_rank,
            "hops": self.hops,
            "chain": self.chain,
            "hf_url": self.hf_url,
        }


@dataclass(frozen=True, slots=True)
class UndeclaredParent:
    parent_id: str
    parent_license: str
    relationship_type: str
    evidence_source: str
    weight: float
    hf_url: str
    category: str = "UNDECLARED_PARENT"

    def to_dict(self) -> dict[str, str | float]:
        return {
            "category": self.category,
            "parent_id": self.parent_id,
            "parent_license": self.parent_license,
            "relationship_type": self.relationship_type,
            "evidence_source": self.evidence_source,
            "weight": self.weight,
            "hf_url": self.hf_url,
        }


@dataclass(frozen=True, slots=True)
class ModelAudit:
    model_id: str
    declared_license: str
    concluded_license: str
    concluded_tier: str
    concluded_rank: int
    has_divergence: bool
    has_undeclared_parent: bool
    has_pickle: bool
    downloads: int
    commit_sha: str
    hf_url: str
    weight_lineage_conflicts: list[WeightLineageConflict]
    dataset_training_risks: list[DatasetTrainingRisk]
    undeclared_parents: list[UndeclaredParent]

    def to_dict(self) -> dict[str, object]:
        return {
            "model_id": self.model_id,
            "declared_license": self.declared_license,
            "concluded_license": self.concluded_license,
            "concluded_tier": self.concluded_tier,
            "concluded_rank": self.concluded_rank,
            "has_divergence": self.has_divergence,
            "has_undeclared_parent": self.has_undeclared_parent,
            "has_pickle": self.has_pickle,
            "downloads": self.downloads,
            "commit_sha": self.commit_sha,
            "hf_url": self.hf_url,
            "weight_lineage_conflicts": [
                c.to_dict() for c in self.weight_lineage_conflicts
            ],
            "dataset_training_risks": [
                r.to_dict() for r in self.dataset_training_risks
            ],
            "undeclared_parents": [u.to_dict() for u in self.undeclared_parents],
        }


@dataclass(frozen=True, slots=True)
class WeightConflictSummary:
    model_id: str
    downloads: int
    declared_license: str
    ancestor_id: str
    ancestor_license: str
    ancestor_tier: str
    ancestor_rank: int
    hops: int
    chain: list[str]
    hf_url: str
    category: str = "WEIGHT_LINEAGE_CONFLICT"


@dataclass(frozen=True, slots=True)
class DatasetRiskSummary:
    model_id: str
    downloads: int
    declared_license: str
    dataset_id: str
    dataset_license: str
    dataset_tier: str
    dataset_rank: int
    hops: int
    chain: list[str]
    hf_url: str
    category: str = "DATASET_TRAINING_RISK"


@dataclass(frozen=True, slots=True)
class UndeclaredParentSummary:
    model_id: str
    downloads: int
    declared_license: str
    parent_id: str
    parent_license: str
    relationship_type: str
    evidence_source: str
    hf_url: str
    category: str = "UNDECLARED_PARENT"


@dataclass(frozen=True, slots=True)
class ChokepointAncestor:
    ancestor_id: str
    ancestor_type: str
    declared_license: str
    license_tier: str
    blast_radius: int
    hf_url: str


@dataclass(frozen=True, slots=True)
class ModelRecommendation:
    model_id: str
    score: float
    declared_license: str
    concluded_license: str
    concluded_tier: str
    has_divergence: bool
    has_pickle: bool
    downloads: int
    pipeline_tag: str
    summary: str
    hf_url: str

    def to_dict(self) -> dict[str, str | float | int | bool]:
        return {
            "model_id": self.model_id,
            "score": self.score,
            "declared_license": self.declared_license,
            "concluded_license": self.concluded_license,
            "concluded_tier": self.concluded_tier,
            "has_divergence": self.has_divergence,
            "has_pickle": self.has_pickle,
            "downloads": self.downloads,
            "pipeline_tag": self.pipeline_tag,
            "summary": self.summary,
            "hf_url": self.hf_url,
        }


@dataclass(frozen=True, slots=True)
class StoreStats:
    models: int
    datasets: int
    licenses: int
    organizations: int
    papers: int
    lineage_edges: int
    trained_on_edges: int
    divergent_models: int
    weight_conflict_models: int
    dataset_risk_models: int
    undeclared_parent_models: int
    pickle_models: int
    has_ontology: bool


def known_model_ids(conn: relate.Connection) -> set[str]:
    """Return the set of all Hugging Face model IDs present in the store."""
    return {str(row["id"]) for row in conn.execute("MATCH (m:Model) RETURN m.id AS id")}


def store_stats(conn: relate.Connection) -> StoreStats:
    """Compute high-level ecosystem statistics from the Relate store."""
    models = int(conn.execute("MATCH (m:Model) RETURN count(m) AS c").single()["c"])
    datasets = int(conn.execute("MATCH (d:Dataset) RETURN count(d) AS c").single()["c"])
    licenses = int(conn.execute("MATCH (l:License) RETURN count(l) AS c").single()["c"])
    organizations = int(
        conn.execute("MATCH (o:Organization) RETURN count(o) AS c").single()["c"]
    )
    papers = int(conn.execute("MATCH (p:Paper) RETURN count(p) AS c").single()["c"])

    lineage_edges = int(
        conn.execute(
            "MATCH (:Model)-[r:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(:Model) RETURN count(r) AS c"
        ).single()["c"]
    )
    trained_on_edges = int(
        conn.execute(
            "MATCH (:Model)-[r:TRAINED_ON]->(:Dataset) RETURN count(r) AS c"
        ).single()["c"]
    )

    flags = conn.execute(
        """
        MATCH (m:Model)
        RETURN
          sum(CASE WHEN m.has_divergence THEN 1 ELSE 0 END) AS divergent_models,
          sum(CASE WHEN m.has_divergence AND m.concluded_source_type = 'Model' THEN 1 ELSE 0 END) AS weight_conflict_models,
          sum(CASE WHEN m.has_divergence AND m.concluded_source_type = 'Dataset' THEN 1 ELSE 0 END) AS dataset_risk_models,
          sum(CASE WHEN m.has_undeclared_parent THEN 1 ELSE 0 END) AS undeclared_parent_models,
          sum(CASE WHEN m.has_pickle THEN 1 ELSE 0 END) AS pickle_models
        """
    ).single()

    ontology_row = conn.execute("CALL db.ontology.get('yaml')").single()
    has_ontology = ontology_row["ontology"] is not None

    return StoreStats(
        models=models,
        datasets=datasets,
        licenses=licenses,
        organizations=organizations,
        papers=papers,
        lineage_edges=lineage_edges,
        trained_on_edges=trained_on_edges,
        divergent_models=int(flags["divergent_models"] or 0),
        weight_conflict_models=int(flags["weight_conflict_models"] or 0),
        dataset_risk_models=int(flags["dataset_risk_models"] or 0),
        undeclared_parent_models=int(flags["undeclared_parent_models"] or 0),
        pickle_models=int(flags["pickle_models"] or 0),
        has_ontology=has_ontology,
    )


def audit_model(conn: relate.Connection, model_id: str) -> ModelAudit | None:
    """Return full DNA compliance audit for a single Hugging Face model ID."""
    meta_rows = list(
        conn.execute(
            """
            MATCH (m:Model {id: $model_id})
            RETURN m.id AS model_id,
                   m.declared_license AS declared_license,
                   m.concluded_license AS concluded_license,
                   m.concluded_tier AS concluded_tier,
                   m.concluded_rank AS concluded_rank,
                   m.has_divergence AS has_divergence,
                   m.has_undeclared_parent AS has_undeclared_parent,
                   m.has_pickle AS has_pickle,
                   m.downloads AS downloads,
                   m.commit_sha AS commit_sha,
                   m.hf_url AS hf_url
            """,
            {"model_id": model_id},
        )
    )
    if not meta_rows:
        return None
    meta = meta_rows[0]

    weight_rows = conn.execute(
        """
        MATCH (m:Model {id: $model_id})
        MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..8]->(anc:Model)
        MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
        WHERE l.tier IN ['non_commercial', 'copyleft', 'custom_restrictive']
        RETURN anc.id AS ancestor_id,
               l.spdx_id AS ancestor_license,
               l.tier AS ancestor_tier,
               l.rank AS ancestor_rank,
               length(p) AS hops,
               [n IN nodes(p) | n.id] AS chain,
               [r IN relationships(p) | type(r)] AS edge_types,
               anc.hf_url AS hf_url
        ORDER BY l.rank DESC, hops ASC, anc.id ASC
        """,
        {"model_id": model_id},
    )
    weight_conflicts = [
        WeightLineageConflict(
            ancestor_id=str(r["ancestor_id"]),
            ancestor_license=str(r["ancestor_license"]),
            ancestor_tier=str(r["ancestor_tier"]),
            ancestor_rank=int(r["ancestor_rank"]),
            hops=int(r["hops"]),
            chain=[str(x) for x in r["chain"]],
            edge_types=[str(x) for x in r["edge_types"]],
            hf_url=str(r["hf_url"]),
        )
        for r in weight_rows
    ]

    dataset_rows = conn.execute(
        """
        MATCH (m:Model {id: $model_id})
        MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..7]->(:Model)-[:TRAINED_ON]->(d:Dataset)
        MATCH (d)-[:DECLARES_LICENSE]->(l:License)
        WHERE l.tier IN ['non_commercial', 'copyleft']
        RETURN d.id AS dataset_id,
               l.spdx_id AS dataset_license,
               l.tier AS dataset_tier,
               l.rank AS dataset_rank,
               length(p) AS hops,
               [n IN nodes(p) | n.id] AS chain,
               d.hf_url AS hf_url
        ORDER BY l.rank DESC, hops ASC, d.id ASC
        """,
        {"model_id": model_id},
    )
    dataset_risks = [
        DatasetTrainingRisk(
            dataset_id=str(r["dataset_id"]),
            dataset_license=str(r["dataset_license"]),
            dataset_tier=str(r["dataset_tier"]),
            dataset_rank=int(r["dataset_rank"]),
            hops=int(r["hops"]),
            chain=[str(x) for x in r["chain"]],
            hf_url=str(r["hf_url"]),
        )
        for r in dataset_rows
    ]

    undeclared_rows = conn.execute(
        """
        MATCH (m:Model {id: $model_id})-[r:MERGED_FROM|ADAPTER_OF]->(p:Model)
        WHERE r.undeclared = true
        RETURN p.id AS parent_id,
               p.declared_license AS parent_license,
               type(r) AS relationship_type,
               r.evidence_source AS evidence_source,
               r.weight AS weight,
               p.hf_url AS hf_url
        ORDER BY p.id ASC
        """,
        {"model_id": model_id},
    )
    undeclared_parents = [
        UndeclaredParent(
            parent_id=str(r["parent_id"]),
            parent_license=str(r["parent_license"]),
            relationship_type=str(r["relationship_type"]),
            evidence_source=str(r["evidence_source"]),
            weight=float(r["weight"]),
            hf_url=str(r["hf_url"]),
        )
        for r in undeclared_rows
    ]

    return ModelAudit(
        model_id=str(meta["model_id"]),
        declared_license=str(meta["declared_license"]),
        concluded_license=str(meta["concluded_license"]),
        concluded_tier=str(meta["concluded_tier"]),
        concluded_rank=int(meta["concluded_rank"]),
        has_divergence=bool(meta["has_divergence"]),
        has_undeclared_parent=bool(meta["has_undeclared_parent"]),
        has_pickle=bool(meta["has_pickle"]),
        downloads=int(meta["downloads"]),
        commit_sha=str(meta["commit_sha"]),
        hf_url=str(meta["hf_url"]),
        weight_lineage_conflicts=weight_conflicts,
        dataset_training_risks=dataset_risks,
        undeclared_parents=undeclared_parents,
    )


def top_weight_conflicts(
    conn: relate.Connection, limit: int = 15
) -> list[WeightConflictSummary]:
    """Top permissive-declared models with upstream :Model weight license conflicts."""
    rows = conn.execute(
        """
        MATCH (m:Model)-[:DECLARES_LICENSE]->(ml:License)
        WHERE ml.tier = 'permissive'
        MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..8]->(anc:Model)
        MATCH (anc)-[:DECLARES_LICENSE]->(al:License)
        WHERE al.tier IN ['non_commercial', 'copyleft', 'custom_restrictive']
        WITH m, anc, al, p
        ORDER BY al.rank DESC, length(p) ASC, anc.id ASC
        WITH m,
             collect({
               ancestor_id: anc.id,
               ancestor_license: al.spdx_id,
               ancestor_tier: al.tier,
               ancestor_rank: al.rank,
               hops: length(p),
               chain: [n IN nodes(p) | n.id]
             })[0] AS worst
        RETURN m.id AS model_id,
               m.downloads AS downloads,
               m.declared_license AS declared_license,
               worst.ancestor_id AS ancestor_id,
               worst.ancestor_license AS ancestor_license,
               worst.ancestor_tier AS ancestor_tier,
               worst.ancestor_rank AS ancestor_rank,
               worst.hops AS hops,
               worst.chain AS chain,
               m.hf_url AS hf_url
        ORDER BY ancestor_rank DESC, downloads DESC
        LIMIT $limit
        """,
        {"limit": limit},
    )
    return [
        WeightConflictSummary(
            model_id=str(r["model_id"]),
            downloads=int(r["downloads"]),
            declared_license=str(r["declared_license"]),
            ancestor_id=str(r["ancestor_id"]),
            ancestor_license=str(r["ancestor_license"]),
            ancestor_tier=str(r["ancestor_tier"]),
            ancestor_rank=int(r["ancestor_rank"]),
            hops=int(r["hops"]),
            chain=[str(x) for x in r["chain"]],
            hf_url=str(r["hf_url"]),
        )
        for r in rows
    ]


def top_dataset_risks(
    conn: relate.Connection, limit: int = 15
) -> list[DatasetRiskSummary]:
    """Top permissive-declared models with upstream :Dataset NC/copyleft training risks."""
    rows = conn.execute(
        """
        MATCH (m:Model {has_divergence: true, concluded_source_type: 'Dataset'})-[:DECLARES_LICENSE]->(ml:License)
        WHERE ml.tier = 'permissive'
          AND m.concluded_tier IN ['non_commercial', 'copyleft']
        WITH m
        ORDER BY m.downloads DESC, m.id ASC
        LIMIT $limit
        MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..7]->(:Model)-[:TRAINED_ON]->(d:Dataset)
        MATCH (d)-[:DECLARES_LICENSE]->(dl:License)
        WHERE dl.tier IN ['non_commercial', 'copyleft']
        WITH m, d, dl, p
        ORDER BY dl.rank DESC, length(p) ASC, d.id ASC
        WITH m,
             collect({
               dataset_id: d.id,
               dataset_license: dl.spdx_id,
               dataset_tier: dl.tier,
               dataset_rank: dl.rank,
               hops: length(p),
               chain: [n IN nodes(p) | n.id]
             })[0] AS worst
        RETURN m.id AS model_id,
               m.downloads AS downloads,
               m.declared_license AS declared_license,
               worst.dataset_id AS dataset_id,
               worst.dataset_license AS dataset_license,
               worst.dataset_tier AS dataset_tier,
               worst.dataset_rank AS dataset_rank,
               worst.hops AS hops,
               worst.chain AS chain,
               m.hf_url AS hf_url
        ORDER BY downloads DESC, dataset_rank DESC
        """,
        {"limit": limit},
    )
    return [
        DatasetRiskSummary(
            model_id=str(r["model_id"]),
            downloads=int(r["downloads"]),
            declared_license=str(r["declared_license"]),
            dataset_id=str(r["dataset_id"]),
            dataset_license=str(r["dataset_license"]),
            dataset_tier=str(r["dataset_tier"]),
            dataset_rank=int(r["dataset_rank"]),
            hops=int(r["hops"]),
            chain=[str(x) for x in r["chain"]],
            hf_url=str(r["hf_url"]),
        )
        for r in rows
    ]


def top_undeclared_parents(
    conn: relate.Connection, limit: int = 15
) -> list[UndeclaredParentSummary]:
    """Top models hiding upstream parents in adapter_config.json or mergekit_config.yml."""
    rows = conn.execute(
        """
        MATCH (m:Model)-[r:MERGED_FROM|ADAPTER_OF]->(p:Model)
        WHERE r.undeclared = true
        RETURN m.id AS model_id,
               m.downloads AS downloads,
               m.declared_license AS declared_license,
               p.id AS parent_id,
               p.declared_license AS parent_license,
               type(r) AS relationship_type,
               r.evidence_source AS evidence_source,
               m.hf_url AS hf_url
        ORDER BY m.downloads DESC, m.id ASC, p.id ASC
        LIMIT $limit
        """,
        {"limit": limit},
    )
    return [
        UndeclaredParentSummary(
            model_id=str(r["model_id"]),
            downloads=int(r["downloads"]),
            declared_license=str(r["declared_license"]),
            parent_id=str(r["parent_id"]),
            parent_license=str(r["parent_license"]),
            relationship_type=str(r["relationship_type"]),
            evidence_source=str(r["evidence_source"]),
            hf_url=str(r["hf_url"]),
        )
        for r in rows
    ]


def chokepoint_ancestors(
    conn: relate.Connection, limit: int = 15
) -> list[ChokepointAncestor]:
    """Base models and datasets with the largest downstream transitive blast radius."""
    model_rows = conn.execute(
        """
        MATCH (anc:Model)<-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..8]-(desc:Model)
        MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
        RETURN anc.id AS ancestor_id,
               'Model' AS ancestor_type,
               anc.declared_license AS declared_license,
               l.tier AS license_tier,
               count(DISTINCT desc) AS blast_radius,
               anc.hf_url AS hf_url
        ORDER BY blast_radius DESC, anc.id ASC
        LIMIT $limit
        """,
        {"limit": limit},
    )
    dataset_rows = conn.execute(
        """
        MATCH (d:Dataset)<-[:TRAINED_ON]-(:Model)<-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..7]-(desc:Model)
        MATCH (d)-[:DECLARES_LICENSE]->(l:License)
        RETURN d.id AS ancestor_id,
               'Dataset' AS ancestor_type,
               d.declared_license AS declared_license,
               l.tier AS license_tier,
               count(DISTINCT desc) AS blast_radius,
               d.hf_url AS hf_url
        ORDER BY blast_radius DESC, d.id ASC
        LIMIT $limit
        """,
        {"limit": limit},
    )

    combined = [
        ChokepointAncestor(
            ancestor_id=str(r["ancestor_id"]),
            ancestor_type=str(r["ancestor_type"]),
            declared_license=str(r["declared_license"]),
            license_tier=str(r["license_tier"]),
            blast_radius=int(r["blast_radius"]),
            hf_url=str(r["hf_url"]),
        )
        for r in [*model_rows, *dataset_rows]
    ]
    combined.sort(key=lambda item: (-item.blast_radius, item.ancestor_id))
    return combined[:limit]


def clean_swap_recommendations(
    conn: relate.Connection,
    query_text: str,
    limit: int = 5,
    *,
    query_vector: list[float] | None = None,
) -> list[ModelRecommendation]:
    """Recommend 100%-ancestry-clean permissive models via Relate Hybrid Search + graph filters."""
    vec = query_vector if query_vector is not None else embed_query(query_text)
    fulltext_q = sanitize_fulltext_query(query_text)

    rows = conn.execute(
        """
        MATCH (m:Model)
        SEARCH m IN (
          COMBINE (
            VECTOR INDEX model_embedding FOR vector($vec, 384, FLOAT32)
              WHERE m.has_divergence = false
                AND m.concluded_tier = 'permissive'
                AND m.has_pickle = false
              LIMIT 80,
            FULLTEXT INDEX model_text FOR $fulltext_query LIMIT 80
          ) USING WRRF
          LIMIT 60
        ) SCORE AS score
        WHERE m.has_divergence = false
          AND m.concluded_tier = 'permissive'
          AND m.has_pickle = false
        RETURN m.id AS model_id,
               score,
               m.declared_license AS declared_license,
               m.concluded_license AS concluded_license,
               m.concluded_tier AS concluded_tier,
               m.has_divergence AS has_divergence,
               m.has_pickle AS has_pickle,
               m.downloads AS downloads,
               m.pipeline_tag AS pipeline_tag,
               m.summary AS summary,
               m.hf_url AS hf_url
        ORDER BY score DESC, m.downloads DESC
        LIMIT $limit
        """,
        {"vec": vec, "fulltext_query": fulltext_q, "limit": limit},
    )
    return [
        ModelRecommendation(
            model_id=str(r["model_id"]),
            score=float(r["score"]),
            declared_license=str(r["declared_license"]),
            concluded_license=str(r["concluded_license"]),
            concluded_tier=str(r["concluded_tier"]),
            has_divergence=bool(r["has_divergence"]),
            has_pickle=bool(r["has_pickle"]),
            downloads=int(r["downloads"]),
            pipeline_tag=str(r["pipeline_tag"]),
            summary=str(r["summary"]),
            hf_url=str(r["hf_url"]),
        )
        for r in rows
    ]


def flat_vector_search(
    conn: relate.Connection,
    query_text: str,
    limit: int = 5,
    *,
    query_vector: list[float] | None = None,
) -> list[ModelRecommendation]:
    """Naive vector-only search WITHOUT graph divergence, tier, or pickle filtering."""
    vec = query_vector if query_vector is not None else embed_query(query_text)

    rows = conn.execute(
        """
        MATCH (m:Model)
        SEARCH m IN (
          VECTOR INDEX model_embedding FOR vector($vec, 384, FLOAT32)
          LIMIT 50
        ) SCORE AS score
        RETURN m.id AS model_id,
               score,
               m.declared_license AS declared_license,
               m.concluded_license AS concluded_license,
               m.concluded_tier AS concluded_tier,
               m.has_divergence AS has_divergence,
               m.has_pickle AS has_pickle,
               m.downloads AS downloads,
               m.pipeline_tag AS pipeline_tag,
               m.summary AS summary,
               m.hf_url AS hf_url
        ORDER BY score DESC, m.downloads DESC
        LIMIT $limit
        """,
        {"vec": vec, "limit": limit},
    )
    return [
        ModelRecommendation(
            model_id=str(r["model_id"]),
            score=float(r["score"]),
            declared_license=str(r["declared_license"]),
            concluded_license=str(r["concluded_license"]),
            concluded_tier=str(r["concluded_tier"]),
            has_divergence=bool(r["has_divergence"]),
            has_pickle=bool(r["has_pickle"]),
            downloads=int(r["downloads"]),
            pipeline_tag=str(r["pipeline_tag"]),
            summary=str(r["summary"]),
            hf_url=str(r["hf_url"]),
        )
        for r in rows
    ]
