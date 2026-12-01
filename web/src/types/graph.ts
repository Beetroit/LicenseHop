export type LicenseTier =
  | "permissive"
  | "unknown"
  | "custom_restrictive"
  | "copyleft"
  | "non_commercial";

export type LineageRelType =
  | "FINE_TUNED_FROM"
  | "MERGED_FROM"
  | "QUANTIZED_FROM"
  | "ADAPTER_OF";

export interface LicenseRecord {
  spdx_id: string;
  tier: LicenseTier;
  commercial_ok: boolean;
  requires_attribution: boolean;
  rank: number;
}

export interface ModelRecord {
  id: string;
  org: string;
  declared_license: string;
  concluded_license: string;
  concluded_tier: LicenseTier;
  concluded_source: string;
  concluded_source_type: string;
  concluded_hops: number;
  has_divergence: boolean;
  has_undeclared_parent: boolean;
  downloads: number;
  likes: number;
  params_b: number;
  weight_format: string;
  has_pickle: boolean;
  commit_sha: string;
  hf_url: string;
  summary: string;
  tags_text: string;
}

export interface DatasetRecord {
  id: string;
  declared_license: string;
  hf_url: string;
}

export interface LineageEdgeRecord {
  child: string;
  parent: string;
  type: LineageRelType;
  evidence_source: string;
  undeclared: boolean;
  weight: number;
}

export interface TrainEdgeRecord {
  model: string;
  dataset: string;
}

export interface SeedGraphPayload {
  generated_at: string;
  stats: {
    total_models: number;
    divergent_models: number;
    nc_tainted_models: number;
    custom_restrictive_tainted: number;
    copyleft_tainted: number;
    undeclared_parent_models: number;
    pickle_only_models: number;
  };
  licenses: LicenseRecord[];
  models: ModelRecord[];
  datasets: DatasetRecord[];
  lineage_edges: LineageEdgeRecord[];
  train_edges: TrainEdgeRecord[];
}

export interface KpiStats {
  totalModels: number;
  totalDatasets: number;
  totalLineageEdges: number;
  divergentModels: number;
  undeclaredParentModels: number;
  pickleOnlyModels: number;
  hydrationMs: number;
}

export type CaseStudyTab = "weight" | "undeclared" | "dataset" | "chokepoints" | "pickle";

export interface CaseStudyRow {
  modelId: string;
  downloads: number;
  declaredLicense: string;
  concludedLicense: string;
  concludedTier: LicenseTier;
  concludedSource: string;
  concludedSourceType: string;
  hops: number;
  hasDivergence: boolean;
  hasUndeclaredParent: boolean;
  evidenceSource?: string;
  parentId?: string;
  blastRadius?: number;
  entityType?: "Model" | "Dataset";
  pinnedTag?: string;
}

export interface SearchHit {
  id: string;
  declaredLicense: string;
  concludedLicense: string;
  concludedTier: LicenseTier;
  hasDivergence: boolean;
  hasUndeclaredParent: boolean;
  hasPickle: boolean;
  downloads: number;
  weightFormat: string;
}

export interface GraphNodeData {
  id: string;
  label: string;
  kind: "Model" | "Dataset";
  isFocus: boolean;
  declaredLicense: string;
  concludedLicense: string;
  concludedTier: LicenseTier;
  hasDivergence: boolean;
  hasUndeclaredParent: boolean;
  hasPickle: boolean;
  downloads: number;
  weightFormat: string;
  commitSha: string;
  hfUrl: string;
  summary: string;
  inConflictPath: boolean;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
  relType: LineageRelType | "TRAINED_ON";
  undeclared: boolean;
  evidenceSource: string;
  inConflictPath: boolean;
}

export interface ConflictDetail {
  category: "WEIGHT_LINEAGE_CONFLICT" | "DATASET_TRAINING_RISK" | "UNDECLARED_PARENT";
  sourceId: string;
  license: string;
  tier: string;
  hops: number;
  chain: string[];
  evidenceSource?: string;
  relType?: string;
}

export interface CleanSwapItem {
  modelId: string;
  concludedLicense: string;
  downloads: number;
  weightFormat: string;
  hfUrl: string;
  score: number;
}

export interface AuditGraphPayload {
  focusModel: GraphNodeData;
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  conflicts: ConflictDetail[];
  cleanSwaps: CleanSwapItem[];
  cypher: string;
  params: Record<string, unknown>;
  elapsedMs: number;
}

export interface CypherResult {
  columns: string[];
  rows: Record<string, unknown>[];
  stats: Record<string, unknown> | null;
  error: string | null;
  elapsedMs: number;
}

export interface LiveSubgraphInput {
  rootModelId: string;
  licenses: LicenseRecord[];
  models: ModelRecord[];
  datasets: DatasetRecord[];
  lineageEdges: LineageEdgeRecord[];
  trainEdges: TrainEdgeRecord[];
}

export interface WorkerProgressEvent {
  type: "progress";
  stage: string;
  percent: number;
}

export type WorkerRequest =
  | { id: number; action: "init"; baseUrl: string }
  | { id: number; action: "listCaseStudies"; tab: CaseStudyTab }
  | { id: number; action: "searchModels"; query: string; limit: number }
  | { id: number; action: "auditGraph"; modelId: string }
  | { id: number; action: "runCypher"; statement: string; params: Record<string, unknown> | null }
  | { id: number; action: "ingestLiveSubgraph"; payload: LiveSubgraphInput };

export type WorkerResponse =
  | WorkerProgressEvent
  | { id: number; ok: true; data: unknown }
  | { id: number; ok: false; error: string };
