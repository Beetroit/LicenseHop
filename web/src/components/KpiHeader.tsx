import {
  AlertTriangle,
  Cpu,
  Dna,
  EyeOff,
  FileWarning,
  Terminal,
  Zap,
} from "lucide-react";
import type { KpiStats } from "../types/graph";

interface KpiHeaderProps {
  stats: KpiStats | null;
  lastQueryMs: number | null;
  playgroundOpen: boolean;
  onTogglePlayground: () => void;
}

export function KpiHeader({
  stats,
  lastQueryMs,
  playgroundOpen,
  onTogglePlayground,
}: KpiHeaderProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-[#0b1120]/95 px-4 py-2.5 backdrop-blur">
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
          <Dna className="h-4 w-4" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              ModelDNA
            </h1>
            <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Forensic AI-BOM Lab
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-emerald-400/90">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]" />
            <Cpu className="h-3 w-3 text-emerald-400" />
            <span>
              Relate WASM · Zero Server ·{" "}
              {stats ? stats.totalModels.toLocaleString() : "—"} Models ·{" "}
              {stats ? stats.totalLineageEdges.toLocaleString() : "—"} Edges
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 font-mono text-xs text-red-300">
          <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
          <span className="font-semibold text-red-200">
            {stats ? stats.divergentModels.toLocaleString() : "—"}
          </span>
          <span className="text-[11px] text-red-300/80">Divergent</span>
        </div>

        <div className="undeclared-pulse flex items-center gap-1.5 rounded-md border border-purple-500/40 bg-purple-500/10 px-2.5 py-1 font-mono text-xs text-purple-200">
          <EyeOff className="h-3.5 w-3.5 text-purple-400" />
          <span className="font-semibold text-purple-100">
            {stats ? stats.undeclaredParentModels.toLocaleString() : "—"}
          </span>
          <span className="text-[11px] text-purple-300/80">Undeclared</span>
        </div>

        <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-xs text-amber-200">
          <FileWarning className="h-3.5 w-3.5 text-amber-400" />
          <span className="font-semibold text-amber-100">
            {stats ? stats.pickleOnlyModels.toLocaleString() : "—"}
          </span>
          <span className="text-[11px] text-amber-300/80">Pickle-Only</span>
        </div>

        {lastQueryMs !== null && (
          <div className="hidden items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-300 xl:flex">
            <Zap className="h-3 w-3 text-emerald-400" />
            <span>{lastQueryMs.toFixed(1)} ms</span>
            <span className="text-slate-500">· Relate WASM</span>
          </div>
        )}

        <button
          type="button"
          onClick={onTogglePlayground}
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition ${
            playgroundOpen
              ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
              : "border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 hover:bg-slate-800"
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Cypher 25</span>
        </button>
      </div>
    </header>
  );
}
