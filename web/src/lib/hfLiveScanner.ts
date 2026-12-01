import type {
  DatasetRecord,
  LicenseRecord,
  LineageEdgeRecord,
  LineageRelType,
  LiveSubgraphInput,
  ModelRecord,
  TrainEdgeRecord,
} from "../types/graph";

const HF_BASE = "https://huggingface.co";
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DATASET_SLUG_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/;
const MERGEKIT_MODEL_RE =
  /^\s*-?\s*(?:model|base_model)\s*:\s*["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?/;

const PERMISSIVE = new Set([
  "mit",
  "apache-2.0",
  "bsd-3-clause",
  "bsd-2-clause",
  "isc",
  "cc0-1.0",
  "cc-by-4.0",
  "unlicense",
  "wtfpl",
  "mpl-2.0",
]);
const NO_ATTR = new Set(["cc0-1.0", "unlicense", "wtfpl"]);
const CUSTOM_RESTRICTIVE = new Set([
  "llama2",
  "llama3",
  "llama3.1",
  "llama3.2",
  "llama3.3",
  "llama4",
  "gemma",
  "openrail",
  "openrail++",
  "creativeml-openrail-m",
  "bigscience-bloom-rail-1.0",
  "qwen",
  "deepseek",
  "yi",
  "falcon-180b-tii",
  "nvidia-open-model-license",
]);
const COPYLEFT = new Set([
  "gpl-3.0",
  "agpl-3.0",
  "lgpl-3.0",
  "cc-by-sa-4.0",
  "cc-by-sa-3.0",
  "odbl",
]);
const NON_COMMERCIAL = new Set([
  "cc-by-nc-4.0",
  "cc-by-nc-3.0",
  "cc-by-nc-2.0",
  "cc-by-nc-sa-4.0",
  "cc-by-nc-nd-4.0",
  "qwen-research",
  "mistral-research",
  "llama3-research",
  "fair-noncommercial-research-license",
]);
const ALIASES: Record<string, string> = {
  apache2: "apache-2.0",
  "apache-2": "apache-2.0",
  "bsd-3": "bsd-3-clause",
  "bsd-2": "bsd-2-clause",
  cc0: "cc0-1.0",
  gplv3: "gpl-3.0",
  agplv3: "agpl-3.0",
  lgplv3: "lgpl-3.0",
  "llama-2": "llama2",
  "llama-3": "llama3",
  "llama-3.1": "llama3.1",
  "llama-3.2": "llama3.2",
  "llama-3.3": "llama3.3",
  "llama-4": "llama4",
};

function normalizeLicense(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "unknown";
  let text = raw.trim().toLowerCase();
  if (text.startsWith("license:")) text = text.slice("license:".length).trim();
  if (text.includes(" with ")) text = text.split(" with ")[0].trim();
  for (const suffix of ["-only", "-or-later"]) {
    if (text.endsWith(suffix)) text = text.slice(0, -suffix.length);
  }
  return ALIASES[text] ?? (text || "unknown");
}

function classifyLicense(raw: string | null | undefined): LicenseRecord {
  const norm = normalizeLicense(raw);
  if (PERMISSIVE.has(norm)) {
    return {
      spdx_id: norm,
      tier: "permissive",
      rank: 1,
      commercial_ok: true,
      requires_attribution: !NO_ATTR.has(norm),
    };
  }
  if (CUSTOM_RESTRICTIVE.has(norm)) {
    return {
      spdx_id: norm,
      tier: "custom_restrictive",
      rank: 3,
      commercial_ok: true,
      requires_attribution: true,
    };
  }
  if (COPYLEFT.has(norm)) {
    return {
      spdx_id: norm,
      tier: "copyleft",
      rank: 4,
      commercial_ok: true,
      requires_attribution: true,
    };
  }
  if (NON_COMMERCIAL.has(norm) || norm.includes("noncommercial") || norm.includes("-nc-")) {
    return {
      spdx_id: norm,
      tier: "non_commercial",
      rank: 5,
      commercial_ok: false,
      requires_attribution: true,
    };
  }
  return {
    spdx_id: norm === "other" || norm === "" ? "unknown" : norm,
    tier: "unknown",
    rank: 2,
    commercial_ok: false,
    requires_attribution: true,
  };
}

interface HfModelApiResponse {
  id?: string;
  sha?: string;
  downloads?: number;
  likes?: number;
  pipeline_tag?: string;
  tags?: string[];
  cardData?: {
    license?: string | string[];
    base_model?: string | string[];
    datasets?: string | string[];
  };
  siblings?: Array<{ rfilename?: string }>;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

function inferWeightFormat(files: string[]): { format: string; hasPickle: boolean } {
  const lower = files.map((f) => f.toLowerCase());
  if (lower.some((f) => f.endsWith(".gguf"))) return { format: "gguf", hasPickle: false };
  if (lower.some((f) => f.endsWith(".safetensors"))) {
    return { format: "safetensors", hasPickle: false };
  }
  if (
    lower.some(
      (f) =>
        f.endsWith(".bin") ||
        f.endsWith(".pt") ||
        f.endsWith(".pth") ||
        f.endsWith(".ckpt") ||
        f.endsWith(".pkl"),
    )
  ) {
    return { format: "pickle_only", hasPickle: true };
  }
  return { format: "unknown", hasPickle: false };
}

function inferRelType(hint: string, repoId: string, weightFormat: string): LineageRelType {
  const h = hint.toLowerCase();
  if (h === "quantized" || weightFormat === "gguf" || repoId.toLowerCase().includes("gguf")) {
    return "QUANTIZED_FROM";
  }
  if (h === "merge") return "MERGED_FROM";
  if (h === "adapter") return "ADAPTER_OF";
  return "FINE_TUNED_FROM";
}

function extractLicenseRaw(meta: HfModelApiResponse): string {
  const lic = meta.cardData?.license;
  if (Array.isArray(lic) && lic.length > 0) return String(lic[0]);
  if (typeof lic === "string" && lic.trim()) return lic.trim();
  for (const tag of meta.tags ?? []) {
    if (tag.startsWith("license:")) return tag.slice("license:".length).trim();
  }
  return "unknown";
}

export function isValidHfRepoId(raw: string): boolean {
  return REPO_SLUG_RE.test(raw.trim());
}

export async function scanHuggingFaceLive(
  rawRepoId: string,
  maxDepth = 4,
  onStatus?: (msg: string) => void,
): Promise<LiveSubgraphInput> {
  const rootId = rawRepoId.trim();
  if (!REPO_SLUG_RE.test(rootId)) {
    throw new Error(`Invalid Hugging Face repo ID "${rootId}". Expected format: org/model`);
  }

  const modelsMap = new Map<string, ModelRecord>();
  const licensesMap = new Map<string, LicenseRecord>();
  const lineageEdges: LineageEdgeRecord[] = [];
  const trainEdges: TrainEdgeRecord[] = [];
  const datasetIds = new Set<string>();

  const queue: Array<{ id: string; depth: number }> = [{ id: rootId, depth: 0 }];

  while (queue.length > 0) {
    const next = queue.shift();
    if (!next || modelsMap.has(next.id)) continue;

    onStatus?.(`Fetching HF metadata: ${next.id} (hop ${next.depth}/${maxDepth})…`);
    const encoded = next.id
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const meta = await fetchJson<HfModelApiResponse>(
      `${HF_BASE}/api/models/${encoded}?blobs=false`,
    );

    if (!meta && next.depth === 0) {
      throw new Error(
        `Could not fetch "${rootId}" from Hugging Face API (404, private/gated, or network error).`,
      );
    }

    const safeMeta = meta ?? {};
    const files = (safeMeta.siblings ?? [])
      .map((s) => s.rfilename ?? "")
      .filter(Boolean);
    const { format, hasPickle } = inferWeightFormat(files);
    const lic = classifyLicense(extractLicenseRaw(safeMeta));
    licensesMap.set(lic.spdx_id, lic);

    const org = next.id.includes("/") ? next.id.split("/")[0] : "huggingface";
    const tags = safeMeta.tags ?? [];

    modelsMap.set(next.id, {
      id: next.id,
      org,
      declared_license: lic.spdx_id,
      concluded_license: lic.spdx_id,
      concluded_tier: lic.tier,
      concluded_source: next.id,
      concluded_source_type: "Model",
      concluded_hops: 0,
      has_divergence: false,
      has_undeclared_parent: false,
      downloads: Number(safeMeta.downloads ?? 0),
      likes: Number(safeMeta.likes ?? 0),
      params_b: 0,
      weight_format: format,
      has_pickle: hasPickle,
      commit_sha: String(safeMeta.sha ?? "").slice(0, 12),
      hf_url: `${HF_BASE}/${next.id}`,
      summary: `${next.id} by ${org}. Task: ${safeMeta.pipeline_tag ?? "unknown"}. Declared license: ${lic.spdx_id}.`,
      tags_text: tags.join(" "),
    });

    // Datasets
    const rawDatasets = safeMeta.cardData?.datasets;
    const dsList = Array.isArray(rawDatasets)
      ? rawDatasets
      : typeof rawDatasets === "string"
        ? [rawDatasets]
        : [];
    for (const ds of dsList) {
      const slug = ds.trim();
      if (DATASET_SLUG_RE.test(slug)) {
        datasetIds.add(slug);
        trainEdges.push({ model: next.id, dataset: slug });
      }
    }
    for (const tag of tags) {
      if (tag.startsWith("dataset:")) {
        const slug = tag.slice("dataset:".length).trim();
        if (DATASET_SLUG_RE.test(slug)) {
          datasetIds.add(slug);
          trainEdges.push({ model: next.id, dataset: slug });
        }
      }
    }

    if (next.depth >= maxDepth) continue;

    // Declared parents
    const declaredParents = new Map<string, LineageEdgeRecord>();
    const rawBm = safeMeta.cardData?.base_model;
    const bmList = Array.isArray(rawBm) ? rawBm : typeof rawBm === "string" ? [rawBm] : [];
    for (const rawParent of bmList) {
      const pid = rawParent.trim();
      if (pid !== next.id && REPO_SLUG_RE.test(pid)) {
        declaredParents.set(pid, {
          child: next.id,
          parent: pid,
          type: inferRelType("", next.id, format),
          evidence_source: "cardData.base_model",
          undeclared: false,
          weight: 1.0,
        });
      }
    }
    for (const tag of tags) {
      if (!tag.startsWith("base_model:")) continue;
      const rest = tag.slice("base_model:".length).trim();
      let hint = "";
      let pid = rest;
      const colonIdx = rest.indexOf(":");
      if (colonIdx > 0) {
        const prefix = rest.slice(0, colonIdx);
        if (["finetune", "merge", "quantized", "adapter"].includes(prefix)) {
          hint = prefix;
          pid = rest.slice(colonIdx + 1).trim();
        }
      }
      if (pid !== next.id && REPO_SLUG_RE.test(pid)) {
        const relType = inferRelType(hint, next.id, format);
        const existing = declaredParents.get(pid);
        if (!existing) {
          declaredParents.set(pid, {
            child: next.id,
            parent: pid,
            type: relType,
            evidence_source: "tags.base_model",
            undeclared: false,
            weight: 1.0,
          });
        } else if (hint) {
          existing.type = relType;
        }
      }
    }

    // Undeclared config-file parents
    const fileSet = new Set(files);
    const configEdges: LineageEdgeRecord[] = [];
    if (fileSet.has("adapter_config.json")) {
      onStatus?.(`Inspecting adapter_config.json for ${next.id}…`);
      const cfg = await fetchJson<{ base_model_name_or_path?: string }>(
        `${HF_BASE}/${encoded}/resolve/main/adapter_config.json`,
      );
      const pid = cfg?.base_model_name_or_path?.trim() ?? "";
      if (pid && pid !== next.id && REPO_SLUG_RE.test(pid) && !declaredParents.has(pid)) {
        configEdges.push({
          child: next.id,
          parent: pid,
          type: "ADAPTER_OF",
          evidence_source: "adapter_config.json",
          undeclared: true,
          weight: 1.0,
        });
      }
    }

    for (const mkName of ["mergekit_config.yml", "mergekit_config.yaml"]) {
      if (!fileSet.has(mkName)) continue;
      onStatus?.(`Inspecting ${mkName} for ${next.id}…`);
      const text = await fetchText(`${HF_BASE}/${encoded}/resolve/main/${mkName}`);
      if (!text) continue;
      const seenMk = new Set<string>();
      for (const line of text.split(/\r?\n/)) {
        const m = MERGEKIT_MODEL_RE.exec(line);
        if (!m) continue;
        const pid = m[1].trim();
        if (
          pid !== next.id &&
          REPO_SLUG_RE.test(pid) &&
          !declaredParents.has(pid) &&
          !seenMk.has(pid)
        ) {
          seenMk.add(pid);
          configEdges.push({
            child: next.id,
            parent: pid,
            type: "MERGED_FROM",
            evidence_source: mkName,
            undeclared: true,
            weight: 1.0,
          });
        }
      }
    }

    const combined = [...declaredParents.values(), ...configEdges];
    for (const edge of combined) {
      lineageEdges.push(edge);
      if (!modelsMap.has(edge.parent)) {
        queue.push({ id: edge.parent, depth: next.depth + 1 });
      }
    }
  }

  // Fetch dataset licenses
  const datasets: DatasetRecord[] = [];
  for (const dsId of Array.from(datasetIds).slice(0, 12)) {
    const enc = dsId
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const dsMeta = await fetchJson<HfModelApiResponse>(`${HF_BASE}/api/datasets/${enc}`);
    const dsLic = classifyLicense(dsMeta ? extractLicenseRaw(dsMeta) : "unknown");
    licensesMap.set(dsLic.spdx_id, dsLic);
    datasets.push({
      id: dsId,
      declared_license: dsLic.spdx_id,
      hf_url: `${HF_BASE}/datasets/${dsId}`,
    });
  }

  return {
    rootModelId: rootId,
    licenses: Array.from(licensesMap.values()),
    models: Array.from(modelsMap.values()),
    datasets,
    lineageEdges,
    trainEdges,
  };
}
