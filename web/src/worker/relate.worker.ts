/// <reference lib="webworker" />

import type {
  AuditGraphPayload,
  CaseStudyRow,
  CaseStudyTab,
  CleanSwapItem,
  ConflictDetail,
  CypherResult,
  GraphEdgeData,
  GraphNodeData,
  KpiStats,
  LicenseTier,
  LineageEdgeRecord,
  LineageRelType,
  LiveSubgraphInput,
  SearchHit,
  SeedGraphPayload,
  WorkerRequest,
} from "../types/graph";

interface RelateDbInstance {
  execute(query: string, paramsJson?: string | null): string;
  free(): void;
}

interface RelateWasmModule {
  default: (input?: { module_or_path: string | URL }) => Promise<unknown>;
  RelateDb: new (readOnly?: boolean | null) => RelateDbInstance;
}

interface WireEnvelope {
  columns?: string[];
  rows?: Record<string, unknown>[];
  stats?: Record<string, unknown> | null;
  error?: string | null;
}

let db: RelateDbInstance | null = null;
let lastHydrationMs = 0;

function postProgress(stage: string, percent: number): void {
  self.postMessage({ type: "progress", stage, percent });
}

function execCypher(
  statement: string,
  params: Record<string, unknown> | null = null,
): CypherResult {
  if (!db) {
    throw new Error("Relate WASM database is not initialized.");
  }
  const t0 = performance.now();
  const raw = db.execute(statement, params ? JSON.stringify(params) : null);
  const elapsedMs = performance.now() - t0;
  const parsed = JSON.parse(raw) as WireEnvelope;
  return {
    columns: parsed.columns ?? [],
    rows: parsed.rows ?? [],
    stats: parsed.stats ?? null,
    error: parsed.error ?? null,
    elapsedMs,
  };
}

function mustExec(
  statement: string,
  params: Record<string, unknown> | null = null,
): CypherResult {
  const res = execCypher(statement, params);
  if (res.error) {
    throw new Error(`Relate Cypher error: ${res.error}`);
  }
  return res;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v == null ? fallback : String(v);
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : Number(v ?? fallback) || fallback;
}

function asBool(v: unknown): boolean {
  return Boolean(v);
}

function asTier(v: unknown): LicenseTier {
  const s = asString(v, "unknown");
  if (
    s === "permissive" ||
    s === "unknown" ||
    s === "custom_restrictive" ||
    s === "copyleft" ||
    s === "non_commercial"
  ) {
    return s;
  }
  return "unknown";
}

function shortLabel(id: string): string {
  const idx = id.indexOf("/");
  const tail = idx >= 0 ? id.slice(idx + 1) : id;
  return tail.length > 28 ? `${tail.slice(0, 26)}…` : tail;
}

function sanitizeFulltextQuery(raw: string): string {
  const tokens = raw.match(/[A-Za-z0-9._]+/g) ?? [];
  return tokens.slice(0, 8).join(" ");
}

const EDGE_WRITE_TEMPLATES: Record<LineageRelType, string> = {
  FINE_TUNED_FROM: `UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:FINE_TUNED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight`,
  MERGED_FROM: `UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:MERGED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight`,
  QUANTIZED_FROM: `UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:QUANTIZED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight`,
  ADAPTER_OF: `UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:ADAPTER_OF]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight`,
};

function computeStats(): KpiStats {
  const counts = mustExec(`
    MATCH (m:Model)
    RETURN count(m) AS total_models,
           sum(CASE WHEN m.has_divergence THEN 1 ELSE 0 END) AS divergent_models,
           sum(CASE WHEN m.has_undeclared_parent THEN 1 ELSE 0 END) AS undeclared_models,
           sum(CASE WHEN m.has_pickle THEN 1 ELSE 0 END) AS pickle_models
  `).rows[0];
  const dsCount = mustExec("MATCH (d:Dataset) RETURN count(d) AS c").rows[0];
  const edgeCount = mustExec(
    "MATCH (:Model)-[r:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(:Model) RETURN count(r) AS c",
  ).rows[0];

  return {
    totalModels: asNumber(counts?.total_models),
    totalDatasets: asNumber(dsCount?.c),
    totalLineageEdges: asNumber(edgeCount?.c),
    divergentModels: asNumber(counts?.divergent_models),
    undeclaredParentModels: asNumber(counts?.undeclared_models),
    pickleOnlyModels: asNumber(counts?.pickle_models),
    hydrationMs: lastHydrationMs,
  };
}

async function handleInit(baseUrl: string): Promise<KpiStats> {
  const t0 = performance.now();
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;

  postProgress("Loading Relate WASM binary (7.1 MB)…", 12);
  const wasmMod = (await import(
    /* @vite-ignore */ `${normalizedBase}relate/relate.js`
  )) as RelateWasmModule;
  await wasmMod.default({ module_or_path: `${normalizedBase}relate/relate_bg.wasm` });

  db = new wasmMod.RelateDb();

  postProgress("Creating graph indexes…", 24);
  mustExec("CREATE INDEX license_id IF NOT EXISTS FOR (l:License) ON (l.spdx_id)");
  mustExec("CREATE INDEX model_id IF NOT EXISTS FOR (m:Model) ON (m.id)");
  mustExec("CREATE INDEX dataset_id IF NOT EXISTS FOR (d:Dataset) ON (d.id)");

  postProgress("Fetching Hugging Face seed graph…", 35);
  const resp = await fetch(`${normalizedBase}seed-graph.json`);
  if (!resp.ok) {
    throw new Error(`Failed to fetch seed-graph.json (HTTP ${resp.status})`);
  }
  const seed = (await resp.json()) as SeedGraphPayload;

  postProgress(`Hydrating ${seed.licenses.length} SPDX licenses…`, 42);
  mustExec(
    `UNWIND $rows AS row
     MERGE (l:License {spdx_id: row.spdx_id})
     SET l.tier = row.tier,
         l.rank = row.rank,
         l.commercial_ok = row.commercial_ok,
         l.requires_attribution = row.requires_attribution`,
    { rows: seed.licenses },
  );

  postProgress(`Hydrating ${seed.models.length.toLocaleString()} models…`, 54);
  for (const batch of chunkArray(seed.models, 500)) {
    mustExec(
      `UNWIND $rows AS row
       MERGE (m:Model {id: row.id})
       SET m.org = row.org,
           m.declared_license = row.declared_license,
           m.concluded_license = row.concluded_license,
           m.concluded_tier = row.concluded_tier,
           m.concluded_source = row.concluded_source,
           m.concluded_source_type = row.concluded_source_type,
           m.concluded_hops = row.concluded_hops,
           m.has_divergence = row.has_divergence,
           m.has_undeclared_parent = row.has_undeclared_parent,
           m.downloads = row.downloads,
           m.likes = row.likes,
           m.params_b = row.params_b,
           m.weight_format = row.weight_format,
           m.has_pickle = row.has_pickle,
           m.commit_sha = row.commit_sha,
           m.hf_url = row.hf_url,
           m.summary = row.summary,
           m.tags_text = row.tags_text
       WITH m, row
       MATCH (l:License {spdx_id: row.declared_license})
       MERGE (m)-[:DECLARES_LICENSE]->(l)`,
      { rows: batch },
    );
  }

  postProgress(`Hydrating ${seed.datasets.length.toLocaleString()} datasets…`, 68);
  for (const batch of chunkArray(seed.datasets, 500)) {
    mustExec(
      `UNWIND $rows AS row
       MERGE (d:Dataset {id: row.id})
       SET d.declared_license = row.declared_license,
           d.hf_url = row.hf_url
       WITH d, row
       MATCH (l:License {spdx_id: row.declared_license})
       MERGE (d)-[:DECLARES_LICENSE]->(l)`,
      { rows: batch },
    );
  }

  postProgress(`Linking ${seed.lineage_edges.length.toLocaleString()} lineage edges…`, 78);
  const byType: Record<LineageRelType, LineageEdgeRecord[]> = {
    FINE_TUNED_FROM: [],
    MERGED_FROM: [],
    QUANTIZED_FROM: [],
    ADAPTER_OF: [],
  };
  for (const edge of seed.lineage_edges) {
    byType[edge.type].push(edge);
  }
  for (const relType of Object.keys(byType) as LineageRelType[]) {
    const edges = byType[relType];
    for (const batch of chunkArray(edges, 500)) {
      mustExec(EDGE_WRITE_TEMPLATES[relType], { rows: batch });
    }
  }

  postProgress(`Linking ${seed.train_edges.length.toLocaleString()} dataset edges…`, 88);
  for (const batch of chunkArray(seed.train_edges, 500)) {
    mustExec(
      `UNWIND $rows AS row
       MATCH (m:Model {id: row.model})
       MATCH (d:Dataset {id: row.dataset})
       MERGE (m)-[:TRAINED_ON]->(d)`,
      { rows: batch },
    );
  }

  postProgress("Building Relate FULLTEXT INDEX model_text…", 95);
  mustExec(
    "CREATE FULLTEXT INDEX model_text IF NOT EXISTS FOR (m:Model) ON EACH [m.id, m.summary, m.tags_text]",
  );

  lastHydrationMs = Math.round(performance.now() - t0);
  postProgress("Relate WASM ready", 100);
  return computeStats();
}

function handleListCaseStudies(tab: CaseStudyTab): {
  rows: CaseStudyRow[];
  cypher: string;
  elapsedMs: number;
} {
  if (tab === "weight") {
    const cypher = `MATCH (m:Model {has_divergence: true, concluded_source_type: 'Model'})
RETURN m.id AS model_id,
       m.downloads AS downloads,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent
ORDER BY CASE m.concluded_tier
           WHEN 'non_commercial' THEN 5
           WHEN 'copyleft' THEN 4
           WHEN 'custom_restrictive' THEN 3
           ELSE 1
         END DESC,
         m.downloads DESC
LIMIT 30`;
    const res = mustExec(cypher);
    return {
      cypher,
      elapsedMs: res.elapsedMs,
      rows: res.rows.map((r) => ({
        modelId: asString(r.model_id),
        downloads: asNumber(r.downloads),
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.concluded_license),
        concludedTier: asTier(r.concluded_tier),
        concludedSource: asString(r.concluded_source),
        concludedSourceType: asString(r.concluded_source_type),
        hops: asNumber(r.hops),
        hasDivergence: asBool(r.has_divergence),
        hasUndeclaredParent: asBool(r.has_undeclared_parent),
      })),
    };
  }

  if (tab === "undeclared") {
    const cypher = `MATCH (m:Model)-[r:MERGED_FROM|ADAPTER_OF]->(p:Model)
WHERE r.undeclared = true
RETURN m.id AS model_id,
       m.downloads AS downloads,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       p.id AS parent_id,
       r.evidence_source AS evidence_source,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent
ORDER BY m.downloads DESC, m.id ASC
LIMIT 30`;
    const res = mustExec(cypher);
    return {
      cypher,
      elapsedMs: res.elapsedMs,
      rows: res.rows.map((r) => ({
        modelId: asString(r.model_id),
        downloads: asNumber(r.downloads),
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.concluded_license),
        concludedTier: asTier(r.concluded_tier),
        concludedSource: asString(r.parent_id),
        concludedSourceType: "Model",
        hops: 1,
        hasDivergence: asBool(r.has_divergence),
        hasUndeclaredParent: asBool(r.has_undeclared_parent),
        parentId: asString(r.parent_id),
        evidenceSource: asString(r.evidence_source),
      })),
    };
  }

  if (tab === "dataset") {
    const cypher = `MATCH (m:Model {has_divergence: true, concluded_source_type: 'Dataset'})
RETURN m.id AS model_id,
       m.downloads AS downloads,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent
ORDER BY m.downloads DESC
LIMIT 30`;
    const res = mustExec(cypher);
    return {
      cypher,
      elapsedMs: res.elapsedMs,
      rows: res.rows.map((r) => ({
        modelId: asString(r.model_id),
        downloads: asNumber(r.downloads),
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.concluded_license),
        concludedTier: asTier(r.concluded_tier),
        concludedSource: asString(r.concluded_source),
        concludedSourceType: "Dataset",
        hops: asNumber(r.hops),
        hasDivergence: asBool(r.has_divergence),
        hasUndeclaredParent: asBool(r.has_undeclared_parent),
      })),
    };
  }

  if (tab === "pickle") {
    const cypher = `MATCH (m:Model {has_pickle: true})
RETURN m.id AS model_id,
       m.downloads AS downloads,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent
ORDER BY m.downloads DESC
LIMIT 30`;
    const res = mustExec(cypher);
    return {
      cypher,
      elapsedMs: res.elapsedMs,
      rows: res.rows.map((r) => ({
        modelId: asString(r.model_id),
        downloads: asNumber(r.downloads),
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.concluded_license),
        concludedTier: asTier(r.concluded_tier),
        concludedSource: asString(r.concluded_source),
        concludedSourceType: asString(r.concluded_source_type),
        hops: asNumber(r.hops),
        hasDivergence: asBool(r.has_divergence),
        hasUndeclaredParent: asBool(r.has_undeclared_parent),
      })),
    };
  }

  const cypher = `MATCH (anc:Model)<-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..6]-(desc:Model)
MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
RETURN anc.id AS model_id,
       anc.downloads AS downloads,
       anc.declared_license AS declared_license,
       anc.concluded_license AS concluded_license,
       l.tier AS concluded_tier,
       count(DISTINCT desc) AS blast_radius,
       anc.has_divergence AS has_divergence,
       anc.has_undeclared_parent AS has_undeclared_parent
ORDER BY blast_radius DESC, anc.id ASC
LIMIT 25`;
  const res = mustExec(cypher);
  return {
    cypher,
    elapsedMs: res.elapsedMs,
    rows: res.rows.map((r) => ({
      modelId: asString(r.model_id),
      downloads: asNumber(r.downloads),
      declaredLicense: asString(r.declared_license),
      concludedLicense: asString(r.concluded_license),
      concludedTier: asTier(r.concluded_tier),
      concludedSource: asString(r.model_id),
      concludedSourceType: "Model",
      hops: 0,
      hasDivergence: asBool(r.has_divergence),
      hasUndeclaredParent: asBool(r.has_undeclared_parent),
      blastRadius: asNumber(r.blast_radius),
      entityType: "Model",
    })),
  };
}

function handleSearchModels(
  rawQuery: string,
  limit: number,
): { hits: SearchHit[]; cypher: string; elapsedMs: number } {
  const cleaned = sanitizeFulltextQuery(rawQuery);
  if (!cleaned) {
    return { hits: [], cypher: "", elapsedMs: 0 };
  }

  const ftCypher = `CALL db.index.fulltext.queryNodes('model_text', $q) YIELD node AS m, score
RETURN m.id AS id,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent,
       m.has_pickle AS has_pickle,
       m.downloads AS downloads,
       m.weight_format AS weight_format
ORDER BY score DESC, m.downloads DESC
LIMIT $limit`;

  const ftRes = execCypher(ftCypher, { q: cleaned, limit });
  if (!ftRes.error && ftRes.rows.length > 0) {
    return {
      cypher: ftCypher,
      elapsedMs: ftRes.elapsedMs,
      hits: ftRes.rows.map((r) => ({
        id: asString(r.id),
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.concluded_license),
        concludedTier: asTier(r.concluded_tier),
        hasDivergence: asBool(r.has_divergence),
        hasUndeclaredParent: asBool(r.has_undeclared_parent),
        hasPickle: asBool(r.has_pickle),
        downloads: asNumber(r.downloads),
        weightFormat: asString(r.weight_format),
      })),
    };
  }

  const fallbackCypher = `MATCH (m:Model)
WHERE toLower(m.id) CONTAINS toLower($q) OR toLower(m.tags_text) CONTAINS toLower($q)
RETURN m.id AS id,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent,
       m.has_pickle AS has_pickle,
       m.downloads AS downloads,
       m.weight_format AS weight_format
ORDER BY m.downloads DESC
LIMIT $limit`;
  const fbRes = mustExec(fallbackCypher, { q: rawQuery.trim(), limit });
  return {
    cypher: fallbackCypher,
    elapsedMs: fbRes.elapsedMs,
    hits: fbRes.rows.map((r) => ({
      id: asString(r.id),
      declaredLicense: asString(r.declared_license),
      concludedLicense: asString(r.concluded_license),
      concludedTier: asTier(r.concluded_tier),
      hasDivergence: asBool(r.has_divergence),
      hasUndeclaredParent: asBool(r.has_undeclared_parent),
      hasPickle: asBool(r.has_pickle),
      downloads: asNumber(r.downloads),
      weightFormat: asString(r.weight_format),
    })),
  };
}

function handleAuditGraph(modelId: string): AuditGraphPayload {
  const t0 = performance.now();
  const focusCypher = `MATCH (m:Model {id: $model_id})
OPTIONAL MATCH p = (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..6]->(anc:Model)
WITH m, collect(DISTINCT anc) AS ancestors
RETURN m.id AS id,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS concluded_hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent,
       m.has_pickle AS has_pickle,
       m.downloads AS downloads,
       m.weight_format AS weight_format,
       m.commit_sha AS commit_sha,
       m.hf_url AS hf_url,
       m.summary AS summary,
       m.tags_text AS tags_text,
       [a IN ancestors | a.id] AS ancestor_ids`;

  const focusRes = mustExec(focusCypher, { model_id: modelId });
  if (focusRes.rows.length === 0) {
    throw new Error(`Model not found in Relate WASM store: ${modelId}`);
  }
  const f = focusRes.rows[0];
  const ancestorIds = (Array.isArray(f.ancestor_ids) ? f.ancestor_ids : [modelId]).map((x) =>
    asString(x),
  );
  if (!ancestorIds.includes(modelId)) {
    ancestorIds.unshift(modelId);
  }

  // Fetch all model nodes in the ancestor closure
  const modelNodesRes = mustExec(
    `MATCH (m:Model)
     WHERE m.id IN $ids
     RETURN m.id AS id,
            m.declared_license AS declared_license,
            m.concluded_license AS concluded_license,
            m.concluded_tier AS concluded_tier,
            m.has_divergence AS has_divergence,
            m.has_undeclared_parent AS has_undeclared_parent,
            m.has_pickle AS has_pickle,
            m.downloads AS downloads,
            m.weight_format AS weight_format,
            m.commit_sha AS commit_sha,
            m.hf_url AS hf_url,
            m.summary AS summary`,
    { ids: ancestorIds },
  );

  // Fetch all lineage edges inside the ancestor closure
  const edgesRes = mustExec(
    `MATCH (c:Model)-[r:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(p:Model)
     WHERE c.id IN $ids AND p.id IN $ids
     RETURN c.id AS source,
            p.id AS target,
            type(r) AS rel_type,
            r.undeclared AS undeclared,
            r.evidence_source AS evidence_source`,
    { ids: ancestorIds },
  );

  // Fetch datasets linked to any model in the ancestor closure
  const dsRes = mustExec(
    `MATCH (m:Model)-[:TRAINED_ON]->(d:Dataset)-[:DECLARES_LICENSE]->(l:License)
     WHERE m.id IN $ids
     RETURN m.id AS source,
            d.id AS dataset_id,
            d.declared_license AS declared_license,
            l.tier AS tier,
            l.rank AS rank,
            d.hf_url AS hf_url
     ORDER BY l.rank DESC, d.id ASC
     LIMIT 24`,
    { ids: ancestorIds },
  );

  // Shortest conflict chains (weight + dataset + undeclared)
  const weightConflictsRes = mustExec(
    `MATCH (m:Model {id: $model_id})
     MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..6]->(anc:Model)
     MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
     WHERE l.tier IN ['non_commercial', 'copyleft', 'custom_restrictive']
     RETURN anc.id AS source_id,
            l.spdx_id AS license,
            l.tier AS tier,
            l.rank AS rank,
            length(p) AS hops,
            [n IN nodes(p) | n.id] AS chain
     ORDER BY l.rank DESC, hops ASC, anc.id ASC
     LIMIT 8`,
    { model_id: modelId },
  );

  const dsConflictsRes = mustExec(
    `MATCH (m:Model {id: $model_id})
     MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*0..6]->(:Model)-[:TRAINED_ON]->(d:Dataset)
     MATCH (d)-[:DECLARES_LICENSE]->(l:License)
     WHERE l.tier IN ['non_commercial', 'copyleft']
     RETURN d.id AS source_id,
            l.spdx_id AS license,
            l.tier AS tier,
            l.rank AS rank,
            length(p) AS hops,
            [n IN nodes(p) | n.id] AS chain
     ORDER BY l.rank DESC, hops ASC, d.id ASC
     LIMIT 8`,
    { model_id: modelId },
  );

  const undeclaredRes = mustExec(
    `MATCH (m:Model {id: $model_id})-[r:MERGED_FROM|ADAPTER_OF]->(p:Model)
     WHERE r.undeclared = true
     RETURN p.id AS parent_id,
            p.declared_license AS parent_license,
            type(r) AS rel_type,
            r.evidence_source AS evidence_source
     ORDER BY p.id ASC`,
    { model_id: modelId },
  );

  const conflicts: ConflictDetail[] = [];
  const conflictNodeSet = new Set<string>();
  const conflictEdgePairs = new Set<string>();

  const markChain = (chain: string[]): void => {
    for (let i = 0; i < chain.length; i++) {
      conflictNodeSet.add(chain[i]);
      if (i + 1 < chain.length) {
        conflictEdgePairs.add(`${chain[i]}->${chain[i + 1]}`);
      }
    }
  };

  for (const r of weightConflictsRes.rows) {
    const chain = (Array.isArray(r.chain) ? r.chain : []).map((x) => asString(x));
    if (conflicts.length === 0) {
      markChain(chain);
    }
    conflicts.push({
      category: "WEIGHT_LINEAGE_CONFLICT",
      sourceId: asString(r.source_id),
      license: asString(r.license),
      tier: asString(r.tier),
      hops: asNumber(r.hops),
      chain,
    });
  }

  for (const r of dsConflictsRes.rows) {
    const chain = (Array.isArray(r.chain) ? r.chain : []).map((x) => asString(x));
    if (conflictNodeSet.size === 0) {
      markChain(chain);
    }
    conflicts.push({
      category: "DATASET_TRAINING_RISK",
      sourceId: asString(r.source_id),
      license: asString(r.license),
      tier: asString(r.tier),
      hops: asNumber(r.hops),
      chain,
    });
  }

  for (const r of undeclaredRes.rows) {
    const pid = asString(r.parent_id);
    markChain([modelId, pid]);
    conflicts.push({
      category: "UNDECLARED_PARENT",
      sourceId: pid,
      license: asString(r.parent_license),
      tier: "undeclared",
      hops: 1,
      chain: [modelId, pid],
      evidenceSource: asString(r.evidence_source),
      relType: asString(r.rel_type),
    });
  }

  const nodesMap = new Map<string, GraphNodeData>();
  for (const r of modelNodesRes.rows) {
    const id = asString(r.id);
    nodesMap.set(id, {
      id,
      label: shortLabel(id),
      kind: "Model",
      isFocus: id === modelId,
      declaredLicense: asString(r.declared_license),
      concludedLicense: asString(r.concluded_license),
      concludedTier: asTier(r.concluded_tier),
      hasDivergence: asBool(r.has_divergence),
      hasUndeclaredParent: asBool(r.has_undeclared_parent),
      hasPickle: asBool(r.has_pickle),
      downloads: asNumber(r.downloads),
      weightFormat: asString(r.weight_format),
      commitSha: asString(r.commit_sha),
      hfUrl: asString(r.hf_url),
      summary: asString(r.summary),
      inConflictPath: conflictNodeSet.has(id),
    });
  }

  const edges: GraphEdgeData[] = [];
  const edgeSeen = new Set<string>();
  for (const r of edgesRes.rows) {
    const source = asString(r.source);
    const target = asString(r.target);
    const relType = asString(r.rel_type) as LineageRelType;
    const key = `${source}|${relType}|${target}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    edges.push({
      id: key,
      source,
      target,
      relType,
      undeclared: asBool(r.undeclared),
      evidenceSource: asString(r.evidence_source),
      inConflictPath: conflictEdgePairs.has(`${source}->${target}`),
    });
  }

  for (const r of dsRes.rows) {
    const source = asString(r.source);
    const dsId = asString(r.dataset_id);
    const dsNodeId = `dataset:${dsId}`;
    const inPath = conflictNodeSet.has(dsId);
    if (!nodesMap.has(dsNodeId)) {
      nodesMap.set(dsNodeId, {
        id: dsNodeId,
        label: shortLabel(dsId),
        kind: "Dataset",
        isFocus: false,
        declaredLicense: asString(r.declared_license),
        concludedLicense: asString(r.declared_license),
        concludedTier: asTier(r.tier),
        hasDivergence: false,
        hasUndeclaredParent: false,
        hasPickle: false,
        downloads: 0,
        weightFormat: "dataset",
        commitSha: "",
        hfUrl: asString(r.hf_url),
        summary: `Training dataset ${dsId} (${asString(r.declared_license)})`,
        inConflictPath: inPath,
      });
    }
    const key = `${source}|TRAINED_ON|${dsNodeId}`;
    if (!edgeSeen.has(key)) {
      edgeSeen.add(key);
      edges.push({
        id: key,
        source,
        target: dsNodeId,
        relType: "TRAINED_ON",
        undeclared: false,
        evidenceSource: "model_card",
        inConflictPath: conflictEdgePairs.has(`${source}->${dsId}`),
      });
    }
  }

  // Clean Swap Alternatives via Relate WASM FULLTEXT INDEX + compliance filters
  const swapTerms = sanitizeFulltextQuery(
    `${modelId.replaceAll("/", " ").replaceAll("-", " ")} ${asString(f.weight_format)}`,
  );
  const cleanSwaps: CleanSwapItem[] = [];
  if (swapTerms) {
    const swapRes = execCypher(
      `CALL db.index.fulltext.queryNodes('model_text', $q) YIELD node AS m, score
       WHERE m.id <> $model_id
         AND m.has_divergence = false
         AND m.concluded_tier = 'permissive'
         AND m.has_pickle = false
       RETURN m.id AS model_id,
              m.concluded_license AS concluded_license,
              m.downloads AS downloads,
              m.weight_format AS weight_format,
              m.hf_url AS hf_url,
              score
       ORDER BY score DESC, m.downloads DESC
       LIMIT 5`,
      { q: swapTerms, model_id: modelId },
    );
    if (!swapRes.error) {
      for (const r of swapRes.rows) {
        cleanSwaps.push({
          modelId: asString(r.model_id),
          concludedLicense: asString(r.concluded_license),
          downloads: asNumber(r.downloads),
          weightFormat: asString(r.weight_format),
          hfUrl: asString(r.hf_url),
          score: asNumber(r.score),
        });
      }
    }
  }

  const focusModel = nodesMap.get(modelId);
  if (!focusModel) {
    throw new Error(`Focus node missing for ${modelId}`);
  }

  return {
    focusModel,
    nodes: Array.from(nodesMap.values()),
    edges,
    conflicts,
    cleanSwaps,
    cypher: focusCypher,
    params: { model_id: modelId },
    elapsedMs: performance.now() - t0,
  };
}

function handleIngestLiveSubgraph(payload: LiveSubgraphInput): {
  stats: KpiStats;
  audit: AuditGraphPayload;
} {
  if (payload.licenses.length > 0) {
    mustExec(
      `UNWIND $rows AS row
       MERGE (l:License {spdx_id: row.spdx_id})
       SET l.tier = row.tier,
           l.rank = row.rank,
           l.commercial_ok = row.commercial_ok,
           l.requires_attribution = row.requires_attribution`,
      { rows: payload.licenses },
    );
  }

  if (payload.models.length > 0) {
    mustExec(
      `UNWIND $rows AS row
       MERGE (m:Model {id: row.id})
       SET m.org = row.org,
           m.declared_license = row.declared_license,
           m.concluded_license = row.concluded_license,
           m.concluded_tier = row.concluded_tier,
           m.concluded_source = row.concluded_source,
           m.concluded_source_type = row.concluded_source_type,
           m.concluded_hops = row.concluded_hops,
           m.has_divergence = row.has_divergence,
           m.has_undeclared_parent = row.has_undeclared_parent,
           m.downloads = row.downloads,
           m.likes = row.likes,
           m.params_b = row.params_b,
           m.weight_format = row.weight_format,
           m.has_pickle = row.has_pickle,
           m.commit_sha = row.commit_sha,
           m.hf_url = row.hf_url,
           m.summary = row.summary,
           m.tags_text = row.tags_text
       WITH m, row
       MATCH (l:License {spdx_id: row.declared_license})
       MERGE (m)-[:DECLARES_LICENSE]->(l)`,
      { rows: payload.models },
    );
  }

  if (payload.datasets.length > 0) {
    mustExec(
      `UNWIND $rows AS row
       MERGE (d:Dataset {id: row.id})
       SET d.declared_license = row.declared_license,
           d.hf_url = row.hf_url
       WITH d, row
       MATCH (l:License {spdx_id: row.declared_license})
       MERGE (d)-[:DECLARES_LICENSE]->(l)`,
      { rows: payload.datasets },
    );
  }

  const byType: Record<LineageRelType, LineageEdgeRecord[]> = {
    FINE_TUNED_FROM: [],
    MERGED_FROM: [],
    QUANTIZED_FROM: [],
    ADAPTER_OF: [],
  };
  for (const edge of payload.lineageEdges) {
    byType[edge.type].push(edge);
  }
  for (const relType of Object.keys(byType) as LineageRelType[]) {
    if (byType[relType].length > 0) {
      mustExec(EDGE_WRITE_TEMPLATES[relType], { rows: byType[relType] });
    }
  }

  if (payload.trainEdges.length > 0) {
    mustExec(
      `UNWIND $rows AS row
       MATCH (m:Model {id: row.model})
       MATCH (d:Dataset {id: row.dataset})
       MERGE (m)-[:TRAINED_ON]->(d)`,
      { rows: payload.trainEdges },
    );
  }

  // Fixed-point Cypher propagation in Relate WASM for newly ingested nodes
  const touchedIds = payload.models.map((m) => m.id);
  mustExec(
    `MATCH (m:Model)-[:TRAINED_ON]->(d:Dataset)-[:DECLARES_LICENSE]->(dl:License)
     WHERE m.id IN $ids AND dl.rank >= 3
     MATCH (ml:License {spdx_id: m.concluded_license})
     WHERE dl.rank > ml.rank
     WITH m, d, dl
     ORDER BY dl.rank DESC, d.id ASC
     WITH m, collect({id: d.id, spdx: dl.spdx_id, tier: dl.tier})[0] AS worst
     SET m.concluded_license = worst.spdx,
         m.concluded_tier = worst.tier,
         m.concluded_hops = 1,
         m.concluded_source = worst.id,
         m.concluded_source_type = 'Dataset'`,
    { ids: touchedIds },
  );

  for (let i = 0; i < 6; i++) {
    const step = mustExec(
      `MATCH (c:Model)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(p:Model)
       WHERE c.id IN $ids
       MATCH (pl:License {spdx_id: p.concluded_license})
       MATCH (cl:License {spdx_id: c.concluded_license})
       WHERE pl.rank >= 3
         AND (pl.rank > cl.rank OR (pl.rank = cl.rank AND p.concluded_hops + 1 < c.concluded_hops))
       WITH c, p, pl
       ORDER BY pl.rank DESC, p.concluded_hops ASC, p.id ASC
       WITH c, collect(p)[0] AS best
       SET c.concluded_license = best.concluded_license,
           c.concluded_tier = best.concluded_tier,
           c.concluded_hops = best.concluded_hops + 1,
           c.concluded_source = best.concluded_source,
           c.concluded_source_type = best.concluded_source_type
       RETURN count(c) AS updated`,
      { ids: touchedIds },
    );
    const updated = asNumber(step.rows[0]?.updated);
    if (updated === 0) break;
  }

  mustExec(
    `MATCH (m:Model)-[:DECLARES_LICENSE]->(ml:License)
     WHERE m.id IN $ids
     MATCH (cl:License {spdx_id: m.concluded_license})
     SET m.has_divergence = (cl.rank > ml.rank AND cl.rank >= 3)`,
    { ids: touchedIds },
  );

  mustExec(
    `MATCH (m:Model)
     WHERE m.id IN $ids
     OPTIONAL MATCH (m)-[r:MERGED_FROM|ADAPTER_OF]->(:Model)
     WHERE r.undeclared = true
     WITH m, count(r) > 0 AS has_u
     SET m.has_undeclared_parent = has_u`,
    { ids: touchedIds },
  );

  return {
    stats: computeStats(),
    audit: handleAuditGraph(payload.rootModelId),
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let data: unknown;
    switch (req.action) {
      case "init":
        data = await handleInit(req.baseUrl);
        break;
      case "listCaseStudies":
        data = handleListCaseStudies(req.tab);
        break;
      case "searchModels":
        data = handleSearchModels(req.query, req.limit);
        break;
      case "auditGraph":
        data = handleAuditGraph(req.modelId);
        break;
      case "runCypher":
        data = execCypher(req.statement, req.params);
        break;
      case "ingestLiveSubgraph":
        data = handleIngestLiveSubgraph(req.payload);
        break;
    }
    self.postMessage({ id: req.id, ok: true, data });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: req.id, ok: false, error: message });
  }
};
