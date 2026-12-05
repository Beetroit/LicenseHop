import type { AuditGraphPayload, GraphNodeData, LicenseTier, LineageRelType } from "../types/graph";

export interface ScaleStep {
  tier: LicenseTier;
  shortLabel: string;
  rank: number;
}

export const LICENSE_SCALE: ScaleStep[] = [
  { tier: "permissive", shortLabel: "Permissive", rank: 1 },
  { tier: "unknown", shortLabel: "Unknown", rank: 2 },
  { tier: "custom_restrictive", shortLabel: "Custom", rank: 3 },
  { tier: "copyleft", shortLabel: "Copyleft", rank: 4 },
  { tier: "non_commercial", shortLabel: "Non-Comm.", rank: 5 },
];

const KNOWN_LICENSE_TIERS: Record<string, LicenseTier> = {
  "apache-2.0": "permissive",
  mit: "permissive",
  "bsd-3-clause": "permissive",
  "bsd-2-clause": "permissive",
  "cc-by-4.0": "permissive",
  unlicense: "permissive",
  isc: "permissive",
  "mpl-2.0": "copyleft",
  "gpl-3.0": "copyleft",
  "agpl-3.0": "copyleft",
  "lgpl-3.0": "copyleft",
  "cc-by-sa-4.0": "copyleft",
  "cc-by-sa-3.0": "copyleft",
  gemma: "custom_restrictive",
  llama2: "custom_restrictive",
  llama3: "custom_restrictive",
  "llama3.1": "custom_restrictive",
  "llama3.2": "custom_restrictive",
  "llama3.3": "custom_restrictive",
  "openrail": "custom_restrictive",
  "openrail++": "custom_restrictive",
  "creativeml-openrail-m": "custom_restrictive",
  qwen: "custom_restrictive",
  "qwen-research": "non_commercial",
  "cc-by-nc-4.0": "non_commercial",
  "cc-by-nc-3.0": "non_commercial",
  "cc-by-nc-sa-4.0": "non_commercial",
  "cc-by-nc-nd-4.0": "non_commercial",
  "cc-by-nc-nd-3.0": "non_commercial",
  "non-commercial": "non_commercial",
  unknown: "unknown",
  other: "unknown",
};

export function inferLicenseTier(spdxId: string): LicenseTier {
  const key = spdxId.trim().toLowerCase();
  if (key in KNOWN_LICENSE_TIERS) {
    return KNOWN_LICENSE_TIERS[key];
  }
  if (key.includes("nc") || key.includes("non-commercial") || key.includes("non_commercial")) {
    return "non_commercial";
  }
  if (key.includes("gpl") || key.includes("sa-") || key.includes("copyleft")) {
    return "copyleft";
  }
  if (key.includes("apache") || key.includes("mit") || key.includes("bsd")) {
    return "permissive";
  }
  if (key.includes("llama") || key.includes("gemma") || key.includes("rail")) {
    return "custom_restrictive";
  }
  return "unknown";
}

export function tierRank(tier: LicenseTier): number {
  const step = LICENSE_SCALE.find((s) => s.tier === tier);
  return step ? step.rank : 2;
}

export function splitArtifactId(rawId: string): { org: string; repo: string; cleanId: string } {
  const cleanId = rawId.replace(/^dataset:/, "");
  const idx = cleanId.indexOf("/");
  if (idx === -1) {
    return { org: "", repo: cleanId, cleanId };
  }
  return {
    org: cleanId.slice(0, idx),
    repo: cleanId.slice(idx + 1),
    cleanId,
  };
}

export function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** Log-scaled 0..100 bar width for download counts so 1K, 100K, and 15M all read clearly. */
export function downloadBarPercent(downloads: number): number {
  if (downloads <= 0) return 6;
  const logVal = Math.log10(downloads + 10);
  // 10 -> 1.3, 30M -> 7.5
  const pct = ((logVal - 1.2) / (7.5 - 1.2)) * 100;
  return Math.max(8, Math.min(100, Math.round(pct)));
}

export function humanRelLabel(relType: LineageRelType | "TRAINED_ON" | string): string {
  switch (relType) {
    case "QUANTIZED_FROM":
      return "Quantized from";
    case "FINE_TUNED_FROM":
      return "Fine-tuned from";
    case "MERGED_FROM":
      return "Merged from";
    case "ADAPTER_OF":
      return "Adapter of";
    case "TRAINED_ON":
      return "Trained on dataset";
    default:
      return relType.toLowerCase().replaceAll("_", " ");
  }
}

export function humanTierLabel(tier: LicenseTier | string): string {
  switch (tier) {
    case "permissive":
      return "Permissive";
    case "non_commercial":
      return "Non-commercial";
    case "copyleft":
      return "Copyleft";
    case "custom_restrictive":
      return "Custom license";
    default:
      return "Unknown";
  }
}

export type SemanticTone = "safe" | "danger" | "warn" | "hidden" | "neutral";
export type SignalLegendTone = Exclude<SemanticTone, "neutral">;

export interface SignalLegendItem {
  tone: SignalLegendTone;
  label: string;
  shortLabel: string;
  description: string;
}

export const SIGNAL_LEGEND: SignalLegendItem[] = [
  {
    tone: "safe",
    label: "Permissive",
    shortLabel: "Permissive",
    description: "Card license matches all traced upstream ancestors",
  },
  {
    tone: "warn",
    label: "Custom / Dataset / Pickle",
    shortLabel: "Custom / Risk",
    description: "Custom/copyleft license, training dataset risk, or pickle weights",
  },
  {
    tone: "danger",
    label: "Non-commercial",
    shortLabel: "Non-comm.",
    description: "Inherits a non-commercial restriction (e.g. cc-by-nc-4.0)",
  },
  {
    tone: "hidden",
    label: "Hidden parent",
    shortLabel: "Hidden parent",
    description: "Undeclared upstream model found in adapter_config.json or mergekit_config.yml",
  },
];

export function tierToTone(tier: LicenseTier): SemanticTone {
  switch (tier) {
    case "permissive":
      return "safe";
    case "non_commercial":
      return "danger";
    case "copyleft":
    case "custom_restrictive":
      return "warn";
    default:
      return "neutral";
  }
}

export interface VerdictInfo {
  title: string;
  summary: string;
  tone: SemanticTone;
}

export function buildVerdict(audit: AuditGraphPayload, node: GraphNodeData): VerdictInfo {
  const weightConflict = audit.conflicts.find((c) => c.category === "WEIGHT_LINEAGE_CONFLICT");
  const undeclared = audit.conflicts.find((c) => c.category === "UNDECLARED_PARENT");
  const datasetRisk = audit.conflicts.find((c) => c.category === "DATASET_TRAINING_RISK");

  if (node.isFocus) {
    if (weightConflict && node.hasDivergence) {
      return {
        title: "License conflict",
        tone: "danger",
        summary: `Claimed on card as ${node.declaredLicense}, but actually inherits ${node.concludedLicense} (${humanTierLabel(node.concludedTier).toLowerCase()}) ${weightConflict.hops} hop${weightConflict.hops === 1 ? "" : "s"} upstream.`,
      };
    }
    if (undeclared) {
      const cfg = undeclared.evidenceSource || "repo config";
      return {
        title: "Hidden parent found",
        tone: "hidden",
        summary: `${cfg} references an unlisted parent (${splitArtifactId(undeclared.sourceId).repo}) missing from the model card.`,
      };
    }
    if (datasetRisk && node.hasDivergence) {
      return {
        title: "Dataset license risk",
        tone: "warn",
        summary: `Weight lineage is clean, but training data includes ${splitArtifactId(datasetRisk.sourceId).repo} under ${datasetRisk.license}.`,
      };
    }
  }

  if (node.kind === "Dataset") {
    return {
      title: "Training dataset",
      tone: tierToTone(node.concludedTier),
      summary: `Upstream dataset in this lineage claiming ${node.declaredLicense}.`,
    };
  }

  if (node.concludedTier === "permissive" && !node.hasDivergence && !node.hasPickle) {
    return {
      title: node.isFocus ? "Verified permissive" : "Permissive ancestor",
      tone: "safe",
      summary: node.isFocus
        ? `Claimed ${node.declaredLicense} matches all traced weight ancestors with safe ${node.weightFormat || "non-pickle"} weights.`
        : `Upstream model claiming ${node.declaredLicense} with no detected conflicts.`,
    };
  }

  if (node.concludedTier === "non_commercial") {
    return {
      title: node.isFocus ? "Non-commercial license" : "Non-commercial ancestor",
      tone: "danger",
      summary: `Carries ${node.concludedLicense} non-commercial terms that restrict downstream commercial use.`,
    };
  }

  if (node.hasPickle && node.isFocus) {
    return {
      title: "Pickle weight risk",
      tone: "warn",
      summary: `Uses pickle-serialized weights (${node.weightFormat || "bin"}), which can execute arbitrary code on load.`,
    };
  }

  return {
    title: humanTierLabel(node.concludedTier),
    tone: tierToTone(node.concludedTier),
    summary: node.isFocus
      ? `Claimed ${node.declaredLicense}; actual inherited tier is ${humanTierLabel(node.concludedTier).toLowerCase()}.`
      : `Upstream model claiming ${node.declaredLicense}.`,
  };
}
