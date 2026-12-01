import {
  AlertOctagon,
  Database,
  EyeOff,
  Flame,
  Globe,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { CaseStudyRow, CaseStudyTab, SearchHit } from "../types/graph";
import { isValidHfRepoId } from "../lib/hfLiveScanner";

interface PinnedDiscovery {
  modelId: string;
  badge: string;
  badgeTone: "crimson" | "violet" | "amber";
  subtitle: string;
}

const PINNED_DISCOVERIES: PinnedDiscovery[] = [
  {
    modelId: "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF",
    badge: "4-HOP NC",
    badgeTone: "crimson",
    subtitle: "apache-2.0 → cc-by-nc-4.0 (4 hops)",
  },
  {
    modelId: "Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF",
    badge: "601K DL · NC",
    badgeTone: "crimson",
    subtitle: "apache-2.0 → cc-by-nc-4.0",
  },
  {
    modelId: "mshojaei77/gemma-3-4b-persian-v0",
    badge: "UNDECLARED ADAPTER",
    badgeTone: "violet",
    subtitle: "adapter_config.json → gemma",
  },
  {
    modelId: "paloalma/Le_Triomphant-ECE-TW3",
    badge: "UNDECLARED MERGE",
    badgeTone: "violet",
    subtitle: "18K dl · mergekit_config.yml → MultiVerse_70B",
  },
  {
    modelId: "HuggingFaceTB/SmolVLM2-500M-Video-Instruct",
    badge: "1.65M DL · DATASET",
    badgeTone: "amber",
    subtitle: "apache-2.0 → ShareGPT4Video (cc-by-nc-4.0)",
  },
];

interface HallOfDivergenceProps {
  activeTab: CaseStudyTab;
  onTabChange: (tab: CaseStudyTab) => void;
  rows: CaseStudyRow[];
  selectedModelId: string | null;
  onSelectModel: (modelId: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchHits: SearchHit[];
  searchMs: number | null;
  liveScanLoading: boolean;
  liveScanStatus: string | null;
  liveScanError: string | null;
  onScanLiveHf: (repoId: string) => void;
}

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function badgeClass(tone: "crimson" | "violet" | "amber"): string {
  if (tone === "crimson") {
    return "border-red-500/40 bg-red-500/15 text-red-300";
  }
  if (tone === "violet") {
    return "border-purple-500/50 bg-purple-500/15 text-purple-200";
  }
  return "border-amber-500/40 bg-amber-500/15 text-amber-200";
}

function tierBadgeClass(tier: string): string {
  switch (tier) {
    case "permissive":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
    case "non_commercial":
      return "border-red-500/40 bg-red-500/15 text-red-300";
    case "copyleft":
    case "custom_restrictive":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    default:
      return "border-slate-600 bg-slate-800 text-slate-300";
  }
}

export function HallOfDivergence({
  activeTab,
  onTabChange,
  rows,
  selectedModelId,
  onSelectModel,
  searchQuery,
  onSearchChange,
  searchHits,
  searchMs,
  liveScanLoading,
  liveScanStatus,
  liveScanError,
  onScanLiveHf,
}: HallOfDivergenceProps) {
  const trimmed = searchQuery.trim();
  const canScanLive = isValidHfRepoId(trimmed);

  const tabs: Array<{ id: CaseStudyTab; label: string; icon: typeof AlertOctagon }> = [
    { id: "weight", label: "Weight", icon: AlertOctagon },
    { id: "undeclared", label: "Undeclared", icon: EyeOff },
    { id: "dataset", label: "Datasets", icon: Database },
    { id: "chokepoints", label: "Chokepoints", icon: Flame },
  ];

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-800/90 bg-[#0b101d] lg:w-[340px] lg:shrink-0">
      {/* Search + Live HF Scanner */}
      <div className="border-b border-slate-800/90 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            id="modeldna-search"
            name="modeldna-search"
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canScanLive && searchHits.length === 0) {
                onScanLiveHf(trimmed);
              }
            }}
            placeholder="Search 3,500 models or paste org/model…"
            className="w-full rounded-md border border-slate-700/90 bg-[#090d16] py-2 pr-8 pl-8 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
          />
          {trimmed && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="absolute top-2 right-2 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!canScanLive || liveScanLoading}
            onClick={() => onScanLiveHf(trimmed)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] font-medium transition ${
              canScanLive && !liveScanLoading
                ? "border-violet-500/60 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25"
                : "cursor-not-allowed border-slate-800 bg-slate-900/60 text-slate-500"
            }`}
            title="Fetch live from Hugging Face API + adapter_config.json / mergekit_config.yml into Relate WASM"
          >
            {liveScanLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
            ) : (
              <Globe className="h-3.5 w-3.5" />
            )}
            <span>{liveScanLoading ? "Scanning HF…" : "Scan Live on HF"}</span>
          </button>
          {searchMs !== null && trimmed && (
            <span className="font-mono text-[10px] text-slate-500">
              {searchMs.toFixed(1)} ms
            </span>
          )}
        </div>

        {liveScanStatus && (
          <p className="mt-1.5 truncate font-mono text-[10px] text-violet-300">
            {liveScanStatus}
          </p>
        )}
        {liveScanError && (
          <p className="mt-1.5 rounded border border-red-500/30 bg-red-500/10 px-2 py-1 font-mono text-[10px] text-red-300">
            {liveScanError}
          </p>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto">
        {trimmed ? (
          <div className="p-2.5">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Relate FULLTEXT Matches ({searchHits.length})
              </span>
            </div>
            {searchHits.length === 0 ? (
              <div className="rounded-md border border-dashed border-slate-800 bg-[#090d16] p-3 text-center font-mono text-xs text-slate-400">
                <p>No local match in 3,500-model seed.</p>
                {canScanLive && (
                  <button
                    type="button"
                    onClick={() => onScanLiveHf(trimmed)}
                    disabled={liveScanLoading}
                    className="mt-2 inline-flex items-center gap-1 rounded border border-violet-500/50 bg-violet-500/15 px-2.5 py-1 text-[11px] text-violet-200 hover:bg-violet-500/25"
                  >
                    <Globe className="h-3 w-3" />
                    Scan {trimmed} live on HF
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                {searchHits.map((hit) => {
                  const active = hit.id === selectedModelId;
                  return (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => onSelectModel(hit.id)}
                      className={`w-full rounded-md border p-2 text-left transition ${
                        active
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : "border-slate-800/90 bg-[#090d16]/70 hover:border-slate-700 hover:bg-slate-900/70"
                      }`}
                    >
                      <div className="truncate font-mono text-xs font-medium text-slate-100">
                        {hit.id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                        <span
                          className={`rounded border px-1.5 py-0.5 ${tierBadgeClass(hit.concludedTier)}`}
                        >
                          {hit.declaredLicense} → {hit.concludedLicense}
                        </span>
                        {hit.hasUndeclaredParent && (
                          <span className="rounded border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 text-purple-200">
                            UNDECLARED
                          </span>
                        )}
                        <span className="ml-auto text-slate-500">
                          {formatDownloads(hit.downloads)} dl
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Pinned 5 Discoveries */}
            <div className="border-b border-slate-800/80 p-2.5">
              <div className="mb-2 flex items-center gap-1.5 px-1">
                <Sparkles className="h-3 w-3 text-amber-400" />
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                  Pinned Real-World Discoveries
                </span>
              </div>
              <div className="space-y-1.5">
                {PINNED_DISCOVERIES.map((item) => {
                  const active = item.modelId === selectedModelId;
                  return (
                    <button
                      key={item.modelId}
                      type="button"
                      onClick={() => onSelectModel(item.modelId)}
                      className={`w-full rounded-md border p-2 text-left transition ${
                        active
                          ? "border-emerald-500/70 bg-emerald-500/10 shadow-[0_0_12px_rgba(16,185,129,0.12)]"
                          : "border-slate-800/90 bg-[#090d16]/80 hover:border-slate-700 hover:bg-slate-900/70"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider ${badgeClass(item.badgeTone)}`}
                        >
                          {item.badge}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] font-semibold text-slate-100">
                        {item.modelId}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                        {item.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4 Curated Tabs */}
            <div className="sticky top-0 z-10 grid grid-cols-4 border-b border-slate-800 bg-[#0b101d] p-1.5">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onTabChange(tab.id)}
                    className={`flex flex-col items-center gap-0.5 rounded py-1.5 font-mono text-[10px] font-medium transition ${
                      active
                        ? "bg-slate-800 text-emerald-300"
                        : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Tab Rows */}
            <div className="space-y-1.5 p-2.5">
              {rows.map((row, idx) => {
                const active = row.modelId === selectedModelId;
                return (
                  <button
                    key={`${row.modelId}-${row.parentId ?? idx}`}
                    type="button"
                    onClick={() => onSelectModel(row.modelId)}
                    className={`w-full rounded-md border p-2 text-left transition ${
                      active
                        ? "border-emerald-500/60 bg-emerald-500/10"
                        : "border-slate-800/80 bg-[#090d16]/60 hover:border-slate-700 hover:bg-slate-900/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[11px] font-medium text-slate-100">
                        {row.modelId}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">
                        {row.blastRadius !== undefined
                          ? `${row.blastRadius} desc`
                          : `${formatDownloads(row.downloads)} dl`}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                      {activeTab === "undeclared" ? (
                        <>
                          <span className="rounded border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 text-purple-200">
                            {row.evidenceSource ?? "config"}
                          </span>
                          <span className="truncate text-slate-400">
                            → {row.parentId}
                          </span>
                        </>
                      ) : activeTab === "chokepoints" ? (
                        <span
                          className={`rounded border px-1.5 py-0.5 ${tierBadgeClass(row.concludedTier)}`}
                        >
                          {row.declaredLicense} · {row.blastRadius} downstream models
                        </span>
                      ) : (
                        <>
                          <span
                            className={`rounded border px-1.5 py-0.5 ${tierBadgeClass(row.concludedTier)}`}
                          >
                            {row.declaredLicense} → {row.concludedLicense}
                          </span>
                          {row.hops > 0 && (
                            <span className="text-slate-500">{row.hops}h</span>
                          )}
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
