import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Database,
  EyeOff,
  FileWarning,
  X,
} from "lucide-react";
import {
  downloadBarPercent,
  formatDownloads,
  splitArtifactId,
  tierToTone,
  type SemanticTone,
} from "../lib/licenseScale";
import type { CaseStudyRow, CaseStudyTab, KpiStats } from "../types/graph";
import { LicenseDeltaBadge, SignalLegendStrip } from "./LicenseBadge";

export type ExplorerTab = "featured" | CaseStudyTab;

interface FeaturedItem {
  modelId: string;
  declaredLicense: string;
  concludedLicense: string;
  tone: SemanticTone;
  downloads: number;
  note: string;
}

const FEATURED_MODELS: FeaturedItem[] = [
  {
    modelId: "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF",
    declaredLicense: "apache-2.0",
    concludedLicense: "cc-by-nc-4.0",
    tone: "danger",
    downloads: 2808,
    note: "4-hop non-commercial",
  },
  {
    modelId: "mshojaei77/gemma-3-4b-persian-v0",
    declaredLicense: "apache-2.0",
    concludedLicense: "gemma",
    tone: "hidden",
    downloads: 1123,
    note: "adapter_config.json",
  },
  {
    modelId: "HuggingFaceTB/SmolVLM2-500M-Video-Instruct",
    declaredLicense: "apache-2.0",
    concludedLicense: "cc-by-nc-4.0",
    tone: "warn",
    downloads: 1651021,
    note: "ShareGPT4Video dataset",
  },
  {
    modelId: "Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF",
    declaredLicense: "apache-2.0",
    concludedLicense: "cc-by-nc-4.0",
    tone: "danger",
    downloads: 601296,
    note: "1-hop non-commercial",
  },
  {
    modelId: "paloalma/Le_Triomphant-ECE-TW3",
    declaredLicense: "apache-2.0",
    concludedLicense: "other",
    tone: "hidden",
    downloads: 18279,
    note: "mergekit_config.yml",
  },
  {
    modelId: "Qwen/Qwen3-14B",
    declaredLicense: "apache-2.0",
    concludedLicense: "apache-2.0",
    tone: "safe",
    downloads: 13342504,
    note: "Verified permissive",
  },
];

interface HallOfDivergenceProps {
  collapsed: boolean;
  stats: KpiStats | null;
  activeTab: ExplorerTab;
  onTabChange: (tab: ExplorerTab) => void;
  rows: CaseStudyRow[];
  selectedModelId: string | null;
  onSelectModel: (modelId: string) => void;
}

function StatusGlyph({ tone }: { tone: SemanticTone }) {
  if (tone === "safe") {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--safe-fg)" }} />;
  }
  if (tone === "hidden") {
    return <EyeOff className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--hidden-fg)" }} />;
  }
  if (tone === "warn") {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--warn-fg)" }} />;
  }
  if (tone === "danger") {
    return <AlertOctagon className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--danger-fg)" }} />;
  }
  return <Database className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ink-muted)" }} />;
}

export function HallOfDivergence({
  collapsed,
  stats,
  activeTab,
  onTabChange,
  rows,
  selectedModelId,
  onSelectModel,
}: HallOfDivergenceProps) {
  const tabs: Array<{ id: ExplorerTab; label: string }> = [
    { id: "featured", label: "Featured" },
    { id: "weight", label: "Weight" },
    { id: "undeclared", label: "Hidden" },
    { id: "dataset", label: "Datasets" },
    { id: "chokepoints", label: "Impact" },
  ];

  const divCount = stats?.divergentModels ?? 0;
  const undCount = stats?.undeclaredParentModels ?? 0;
  const pklCount = stats?.pickleOnlyModels ?? 0;
  const flaggedTotal = divCount + undCount + pklCount;
  const maxFlag = Math.max(divCount, undCount, pklCount, 1);

  const maxBlast =
    activeTab === "chokepoints"
      ? Math.max(...rows.map((r) => r.blastRadius ?? 0), 1)
      : 1;

  return (
    <aside
      aria-label="Model list"
      className={`flex h-full shrink-0 flex-col overflow-hidden border-r transition-[width,opacity] duration-200 ${
        collapsed
          ? "pointer-events-none w-0 border-r-0 opacity-0"
          : "w-full lg:w-[296px]"
      }`}
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Collapsible Database Breakdown & Filter — Co-located above the list it filters */}
      <details
        className="border-b"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <summary className="flex cursor-pointer items-center gap-2 px-3.5 py-2.5 select-none transition-colors hover:bg-[var(--bg-subtle)]">
          <ChevronDown
            className="disclosure-chevron h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--ink-muted)" }}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span
                className="text-[12px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                Database
              </span>
              <span
                className="tabular-nums text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {stats ? stats.totalModels.toLocaleString() : "—"} models ·{" "}
                {stats ? flaggedTotal.toLocaleString() : "—"} flagged
              </span>
            </div>
            {/* 4px stacked proportion bar */}
            <div
              className="mt-1.5 flex h-1 w-full gap-0.5 overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--bg-subtle)" }}
              aria-hidden="true"
            >
              <span
                className="h-full rounded-full"
                style={{
                  width: `${flaggedTotal ? Math.round((divCount / flaggedTotal) * 100) : 34}%`,
                  backgroundColor: "var(--danger-fg)",
                }}
              />
              <span
                className="h-full rounded-full"
                style={{
                  width: `${flaggedTotal ? Math.round((undCount / flaggedTotal) * 100) : 14}%`,
                  backgroundColor: "var(--hidden-fg)",
                }}
              />
              <span
                className="h-full rounded-full"
                style={{
                  width: `${flaggedTotal ? Math.round((pklCount / flaggedTotal) * 100) : 52}%`,
                  backgroundColor: "var(--warn-fg)",
                }}
              />
            </div>
          </div>
        </summary>

        <div className="flex flex-col gap-1 px-2.5 pb-3 pt-1">
          {[
            {
              tab: "weight" as ExplorerTab,
              label: "License conflicts",
              count: divCount,
              color: "var(--danger-fg)",
              icon: AlertOctagon,
            },
            {
              tab: "undeclared" as ExplorerTab,
              label: "Hidden parents",
              count: undCount,
              color: "var(--hidden-fg)",
              icon: EyeOff,
            },
            {
              tab: "pickle" as ExplorerTab,
              label: "Pickle-only weights",
              count: pklCount,
              color: "var(--warn-fg)",
              icon: FileWarning,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.tab;
            return (
              <button
                key={item.tab}
                type="button"
                aria-pressed={active}
                onClick={() => onTabChange(active ? "featured" : item.tab)}
                className="grid grid-cols-[16px_1fr_auto] items-center gap-2 rounded-md border px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-subtle)]"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "transparent",
                  borderColor: active ? "var(--border-strong)" : "transparent",
                  color: "var(--ink-primary)",
                }}
              >
                <Icon className="h-3.5 w-3.5" style={{ color: item.color }} />
                <div>
                  <div className={active ? "font-semibold" : "font-normal"}>
                    {item.label}
                  </div>
                  <div
                    className="mt-1 h-[3px] w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: "var(--bg-subtle)" }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(8, Math.round((item.count / maxFlag) * 100))}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </div>
                <span
                  className="tabular-nums text-[12px] font-semibold"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {item.count.toLocaleString()}
                </span>
              </button>
            );
          })}

          <div
            className="mt-1 flex items-center justify-between border-t px-2 pt-2 text-[11px]"
            style={{
              borderColor: "var(--border-hairline)",
              color: "var(--ink-muted)",
            }}
          >
            <span>Local Relate WASM index</span>
            <span className="tabular-nums">
              {stats ? `${stats.totalLineageEdges.toLocaleString()} edges` : "—"}
            </span>
          </div>
        </div>
      </details>

      {/* Unified Single Tab Bar */}
      <div
        role="tablist"
        aria-label="Filter models"
        className="flex items-center justify-between gap-0.5 border-b px-2.5 py-2"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(tab.id)}
              className="rounded px-2 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors"
              style={
                active
                  ? {
                      backgroundColor: "var(--ink-primary)",
                      color: "var(--bg-surface)",
                    }
                  : { color: "var(--ink-secondary)" }
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <SignalLegendStrip variant="sidebar" />

      {/* Active pickle filter chip when selected from Database drawer */}
      {activeTab === "pickle" && (
        <div
          className="flex items-center justify-between border-b px-3.5 py-2 text-[12px]"
          style={{
            backgroundColor: "var(--warn-bg)",
            borderColor: "var(--warn-border)",
            color: "var(--warn-fg)",
          }}
        >
          <span className="font-medium">Showing: Pickle-only weights</span>
          <button
            type="button"
            onClick={() => onTabChange("featured")}
            aria-label="Clear pickle filter"
            className="inline-flex h-5 w-5 items-center justify-center rounded hover:opacity-75"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Clean Hairline List (Zero nested boxes) */}
      <div className="flex-1 overflow-y-auto">
        {activeTab === "featured"
          ? FEATURED_MODELS.map((item) => {
              const { org, repo } = splitArtifactId(item.modelId);
              const active = item.modelId === selectedModelId;
              return (
                <button
                  key={item.modelId}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectModel(item.modelId)}
                  className="flex w-full flex-col gap-1.5 border-b px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                  style={{
                    borderColor: "var(--border-hairline)",
                    backgroundColor: active ? "var(--bg-active)" : undefined,
                  }}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5">
                      <StatusGlyph tone={item.tone} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-[13px] font-semibold tracking-[-0.01em]"
                        style={{ color: "var(--ink-primary)" }}
                        title={item.modelId}
                      >
                        {repo}
                      </div>
                      <div
                        className="truncate text-[11.5px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {org}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pl-[22px]">
                    <div className="min-w-0 flex-1">
                      <LicenseDeltaBadge
                        declaredLicense={item.declaredLicense}
                        concludedLicense={item.concludedLicense}
                        tone={item.tone}
                        titleOverride={`${item.note}: claims ${item.declaredLicense}, actual ${item.concludedLicense}`}
                      />
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className="tabular-nums text-[11px] font-medium"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        {formatDownloads(item.downloads)}
                      </span>
                      <div
                        className="h-[3px] w-11 overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--border-hairline)" }}
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${downloadBarPercent(item.downloads)}%`,
                            backgroundColor: "var(--ink-secondary)",
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          : rows.map((row, idx) => {
              const { org, repo } = splitArtifactId(row.modelId);
              const active = row.modelId === selectedModelId;
              const tone: SemanticTone =
                activeTab === "undeclared"
                  ? "hidden"
                  : activeTab === "pickle"
                    ? "warn"
                    : activeTab === "dataset"
                      ? "warn"
                      : tierToTone(row.concludedTier);

              const badgeOverride =
                activeTab === "undeclared"
                  ? row.evidenceSource || "repo config"
                  : activeTab === "chokepoints"
                    ? row.declaredLicense
                    : undefined;

              const metricText =
                activeTab === "chokepoints" && row.blastRadius !== undefined
                  ? `${row.blastRadius} models`
                  : formatDownloads(row.downloads);

              const barPct =
                activeTab === "chokepoints" && row.blastRadius !== undefined
                  ? Math.max(10, Math.round((row.blastRadius / maxBlast) * 100))
                  : downloadBarPercent(row.downloads);

              return (
                <button
                  key={`${row.modelId}-${row.parentId ?? idx}`}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectModel(row.modelId)}
                  className="flex w-full flex-col gap-1.5 border-b px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                  style={{
                    borderColor: "var(--border-hairline)",
                    backgroundColor: active ? "var(--bg-active)" : undefined,
                  }}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5">
                      <StatusGlyph tone={tone} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-[13px] font-semibold tracking-[-0.01em]"
                        style={{ color: "var(--ink-primary)" }}
                        title={row.modelId}
                      >
                        {repo}
                      </div>
                      <div
                        className="truncate text-[11.5px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {activeTab === "undeclared" && row.parentId
                          ? `Hidden parent: ${splitArtifactId(row.parentId).repo}`
                          : org || "Hugging Face"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pl-[22px]">
                    <div className="min-w-0 flex-1">
                      <LicenseDeltaBadge
                        declaredLicense={row.declaredLicense}
                        concludedLicense={row.concludedLicense}
                        tone={tone}
                        labelOverride={badgeOverride}
                      />
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className="tabular-nums text-[11px] font-medium"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        {metricText}
                      </span>
                      <div
                        className="h-[3px] w-11 overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--border-hairline)" }}
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: "var(--ink-secondary)",
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
      </div>
    </aside>
  );
}
