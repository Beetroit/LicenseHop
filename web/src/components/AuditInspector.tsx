import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  Database,
  ExternalLink,
  EyeOff,
  FileCode2,
  GitCommitHorizontal,
  ShieldCheck,
} from "lucide-react";
import type { AuditGraphPayload, GraphNodeData } from "../types/graph";

interface AuditInspectorProps {
  audit: AuditGraphPayload | null;
  selectedNode: GraphNodeData | null;
  onSelectModel: (modelId: string) => void;
}

function safeHttpsUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function verdictBanner(audit: AuditGraphPayload, node: GraphNodeData): {
  title: string;
  classes: string;
  icon: typeof AlertOctagon;
} {
  const hasWeight = audit.conflicts.some(
    (c) => c.category === "WEIGHT_LINEAGE_CONFLICT",
  );
  const hasUndeclared = audit.conflicts.some(
    (c) => c.category === "UNDECLARED_PARENT",
  );
  const hasDataset = audit.conflicts.some(
    (c) => c.category === "DATASET_TRAINING_RISK",
  );

  if (node.isFocus) {
    if (hasWeight && node.hasDivergence) {
      return {
        title: "WEIGHT LINEAGE CONFLICT",
        classes: "border-red-500/50 bg-red-500/15 text-red-200",
        icon: AlertOctagon,
      };
    }
    if (hasUndeclared) {
      return {
        title: "UNDECLARED CONFIG PARENT",
        classes: "border-purple-500/50 bg-purple-500/15 text-purple-200",
        icon: EyeOff,
      };
    }
    if (hasDataset && node.hasDivergence) {
      return {
        title: "DATASET TRAINING RISK",
        classes: "border-amber-500/50 bg-amber-500/15 text-amber-200",
        icon: Database,
      };
    }
  }

  if (node.concludedTier === "permissive" && !node.hasDivergence && !node.hasPickle) {
    return {
      title: "VERIFIED CLEAN PERMISSIVE",
      classes: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200",
      icon: CheckCircle2,
    };
  }

  if (node.concludedTier === "non_commercial") {
    return {
      title: "NON-COMMERCIAL RESTRICTED",
      classes: "border-red-500/50 bg-red-500/15 text-red-200",
      icon: AlertOctagon,
    };
  }

  return {
    title: node.concludedTier.toUpperCase().replace("_", " "),
    classes: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    icon: AlertOctagon,
  };
}

export function AuditInspector({
  audit,
  selectedNode,
  onSelectModel,
}: AuditInspectorProps) {
  const node = selectedNode ?? audit?.focusModel ?? null;

  if (!audit || !node) {
    return (
      <aside className="flex w-full items-center justify-center border-l border-slate-800/90 bg-[#0b101d] p-6 font-mono text-xs text-slate-500 lg:w-[360px] lg:shrink-0">
        Select a model to inspect its DNA audit.
      </aside>
    );
  }

  const verdict = verdictBanner(audit, node);
  const VerdictIcon = verdict.icon;
  const externalUrl = safeHttpsUrl(node.hfUrl);
  const displayId = node.kind === "Dataset" ? node.id.replace(/^dataset:/, "") : node.id;

  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto border-l border-slate-800/90 bg-[#0b101d] p-3.5 lg:w-[360px] lg:shrink-0">
      {/* Verdict Banner */}
      <div
        className={`flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs font-bold tracking-wide ${verdict.classes}`}
      >
        <VerdictIcon className="h-4 w-4 shrink-0" />
        <span>{verdict.title}</span>
      </div>

      {/* Node Identity */}
      <div className="mt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
            {node.kind} {node.isFocus ? "· Focus Artifact" : "· Ancestor Node"}
          </span>
          {!node.isFocus && node.kind === "Model" && (
            <button
              type="button"
              onClick={() => onSelectModel(node.id)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-emerald-300 hover:border-emerald-500/50"
            >
              Audit this node →
            </button>
          )}
        </div>
        <h2 className="mt-1 break-all font-mono text-sm font-semibold text-slate-100">
          {displayId}
        </h2>
        {externalUrl && (
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11px] text-sky-400 hover:text-sky-300 hover:underline"
          >
            <span>Open on Hugging Face</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {/* Declared vs Concluded Side-by-Side */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-md border border-slate-800 bg-[#090d16] p-2.5">
          <div className="font-mono text-[10px] uppercase text-slate-500">
            Declared Badge
          </div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-100">
            {node.declaredLicense}
          </div>
        </div>
        <div
          className={`rounded-md border p-2.5 ${
            node.hasDivergence
              ? "border-red-500/40 bg-red-500/10"
              : "border-emerald-500/30 bg-emerald-500/5"
          }`}
        >
          <div className="font-mono text-[10px] uppercase text-slate-400">
            Concluded DNA
          </div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-100">
            {node.concludedLicense}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-slate-400">
            {node.concludedTier}
          </div>
        </div>
      </div>

      {/* Verification Metadata */}
      <div className="mt-3 grid grid-cols-3 gap-1.5 font-mono text-[10px]">
        <div className="rounded border border-slate-800/90 bg-[#090d16] p-2">
          <div className="text-slate-500">Downloads</div>
          <div className="mt-0.5 font-semibold text-slate-200">
            {node.downloads.toLocaleString()}
          </div>
        </div>
        <div className="rounded border border-slate-800/90 bg-[#090d16] p-2">
          <div className="text-slate-500">Weights</div>
          <div
            className={`mt-0.5 font-semibold ${
              node.hasPickle ? "text-amber-300" : "text-emerald-300"
            }`}
          >
            {node.weightFormat || "unknown"}
          </div>
        </div>
        <div className="rounded border border-slate-800/90 bg-[#090d16] p-2">
          <div className="flex items-center gap-1 text-slate-500">
            <GitCommitHorizontal className="h-3 w-3" />
            <span>Commit</span>
          </div>
          <div className="mt-0.5 truncate font-semibold text-slate-200">
            {node.commitSha ? node.commitSha.slice(0, 8) : "n/a"}
          </div>
        </div>
      </div>

      {/* Forensic Evidence Chains */}
      {audit.conflicts.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
            <FileCode2 className="h-3.5 w-3.5 text-red-400" />
            <span>Forensic Evidence ({audit.conflicts.length})</span>
          </div>
          <div className="space-y-2">
            {audit.conflicts.slice(0, 6).map((c, idx) => (
              <div
                key={`${c.category}-${c.sourceId}-${idx}`}
                className={`rounded-md border p-2.5 font-mono text-[11px] ${
                  c.category === "UNDECLARED_PARENT"
                    ? "border-purple-500/40 bg-purple-500/10"
                    : c.category === "DATASET_TRAINING_RISK"
                      ? "border-amber-500/40 bg-amber-500/10"
                      : "border-red-500/35 bg-red-500/10"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-slate-200">
                    {c.category}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {c.evidenceSource ?? `${c.hops} hop(s)`}
                  </span>
                </div>
                <div className="mt-1 text-slate-100">
                  {c.sourceId}{" "}
                  <span className="text-slate-400">({c.license})</span>
                </div>
                {c.chain.length > 1 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
                    {c.chain.map((step, sIdx) => (
                      <span key={`${step}-${sIdx}`} className="inline-flex items-center gap-1">
                        <span className="truncate max-w-[150px] text-slate-300">
                          {step.includes("/") ? step.split("/")[1] : step}
                        </span>
                        {sIdx + 1 < c.chain.length && (
                          <ArrowRight className="h-2.5 w-2.5 text-slate-500" />
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clean Swap Alternatives */}
      <div className="mt-4">
        <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span>Clean Swap Alternatives (Relate WASM)</span>
        </div>
        {audit.cleanSwaps.length === 0 ? (
          <div className="rounded-md border border-slate-800 bg-[#090d16] p-2.5 font-mono text-[11px] text-slate-500">
            No similar clean permissive replacements indexed for this family.
          </div>
        ) : (
          <div className="space-y-1.5">
            {audit.cleanSwaps.map((swap) => (
              <button
                key={swap.modelId}
                type="button"
                onClick={() => onSelectModel(swap.modelId)}
                className="w-full rounded-md border border-emerald-500/25 bg-emerald-500/5 p-2 text-left transition hover:border-emerald-500/60 hover:bg-emerald-500/10"
              >
                <div className="truncate font-mono text-[11px] font-medium text-emerald-100">
                  {swap.modelId}
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-emerald-300/80">
                  <span>
                    {swap.concludedLicense} · {swap.weightFormat}
                  </span>
                  <span className="text-slate-400">
                    {swap.downloads.toLocaleString()} dl
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
