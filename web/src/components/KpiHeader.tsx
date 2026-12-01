import { useEffect, useRef, useState } from "react";
import {
  Globe,
  Loader2,
  Moon,
  PanelLeft,
  Search,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { isValidHfRepoId } from "../lib/hfLiveScanner";
import {
  formatDownloads,
  splitArtifactId,
  tierToTone,
} from "../lib/licenseScale";
import type { SearchHit } from "../types/graph";

export type UiTheme = "light" | "dark";

interface KpiHeaderProps {
  theme: UiTheme;
  onThemeChange: (theme: UiTheme) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  playgroundOpen: boolean;
  onTogglePlayground: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchHits: SearchHit[];
  onSelectModel: (modelId: string) => void;
  liveScanLoading: boolean;
  liveScanStatus: string | null;
  liveScanError: string | null;
  onScanLiveHf: (repoId: string) => void;
}

export function KpiHeader({
  theme,
  onThemeChange,
  sidebarCollapsed,
  onToggleSidebar,
  playgroundOpen,
  onTogglePlayground,
  searchQuery,
  onSearchChange,
  searchHits,
  onSelectModel,
  liveScanLoading,
  liveScanStatus,
  liveScanError,
  onScanLiveHf,
}: KpiHeaderProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const trimmed = searchQuery.trim();
  const canScanLive = isValidHfRepoId(trimmed);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setPopoverOpen(true);
      } else if (e.key === "Escape") {
        setPopoverOpen(false);
        inputRef.current?.blur();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, []);

  const showPopover =
    popoverOpen && (Boolean(trimmed) || liveScanLoading || Boolean(liveScanError));

  return (
    <header
      className="relative z-30 flex h-[52px] shrink-0 items-center justify-between gap-4 border-b px-3.5"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Left: Sidebar Toggle + Clean Wordmark */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-pressed={sidebarCollapsed}
          aria-label="Toggle model sidebar"
          title="Toggle sidebar ([)"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-subtle)]"
          style={{
            color: sidebarCollapsed ? "var(--ink-primary)" : "var(--ink-secondary)",
            backgroundColor: sidebarCollapsed ? "var(--bg-active)" : undefined,
          }}
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="flex select-none items-center gap-2">
          <span
            className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md"
            style={{
              backgroundColor: "var(--ink-primary)",
              color: "var(--bg-surface)",
            }}
            aria-hidden="true"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
            >
              <path d="M7 3c0 6 10 6 10 9s-10 3-10 9" />
              <path d="M17 3c0 6-10 6-10 9s10 3 10 9" />
            </svg>
          </span>
          <h1
            className="text-[15px] font-bold tracking-[-0.02em]"
            style={{ color: "var(--ink-primary)" }}
          >
            ModelDNA
          </h1>
        </div>
      </div>

      {/* Center: Unified Search + On-Demand Live HF Scan */}
      <div ref={wrapRef} className="relative max-w-[440px] flex-1">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
            style={{ color: "var(--ink-muted)" }}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            id="modeldna-search"
            name="modeldna-search"
            type="text"
            autoComplete="off"
            value={searchQuery}
            onFocus={() => setPopoverOpen(true)}
            onChange={(e) => {
              onSearchChange(e.target.value);
              setPopoverOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canScanLive && searchHits.length === 0) {
                e.preventDefault();
                onScanLiveHf(trimmed);
              }
            }}
            placeholder="Search 3,500 models or paste org/model…"
            aria-label="Search models or paste Hugging Face repo ID"
            className="h-8 w-full rounded-md border py-0 pr-12 pl-8 text-[12.5px] transition-colors focus:outline-none"
            style={{
              backgroundColor: popoverOpen ? "var(--bg-surface)" : "var(--bg-canvas)",
              borderColor: popoverOpen ? "var(--border-strong)" : "var(--border-hairline)",
              color: "var(--ink-primary)",
            }}
          />
          {!trimmed && !liveScanLoading && (
            <kbd
              className="pointer-events-none absolute right-2 rounded border px-1.5 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--ink-muted)",
              }}
            >
              ⌘K
            </kbd>
          )}
          {liveScanLoading && (
            <Loader2
              className="absolute right-2.5 h-3.5 w-3.5 animate-spin"
              style={{ color: "var(--hidden-fg)" }}
            />
          )}
          {trimmed && !liveScanLoading && (
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--ink-muted)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Floating Search + Live Scan Popover */}
        {showPopover && (
          <div
            role="listbox"
            className="absolute right-0 left-0 top-[calc(100%+6px)] z-50 max-h-[380px] overflow-y-auto rounded-lg border"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-float)",
            }}
          >
            {liveScanStatus && (
              <div
                className="flex items-center gap-2 border-b px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: "var(--hidden-bg)",
                  borderColor: "var(--hidden-border)",
                  color: "var(--hidden-fg)",
                }}
              >
                {liveScanLoading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
                <span className="truncate">{liveScanStatus}</span>
              </div>
            )}

            {liveScanError && (
              <div
                className="border-b px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: "var(--danger-bg)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-fg)",
                }}
              >
                {liveScanError}
              </div>
            )}

            {searchHits.map((hit) => {
              const { org, repo } = splitArtifactId(hit.id);
              const tone = hit.hasUndeclaredParent
                ? "tone-hidden"
                : `tone-${tierToTone(hit.concludedTier)}`;
              const delta =
                hit.declaredLicense === hit.concludedLicense
                  ? hit.concludedLicense
                  : `${hit.declaredLicense} → ${hit.concludedLicense}`;
              return (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => {
                    onSelectModel(hit.id);
                    onSearchChange("");
                    setPopoverOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 border-b px-3 py-2.5 text-left transition-colors last:border-b-0 hover:bg-[var(--bg-subtle)]"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  <div className="min-w-0">
                    <div
                      className="truncate text-[12.5px] font-semibold"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {repo}
                    </div>
                    <div
                      className="truncate text-[11px]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {org} · {formatDownloads(hit.downloads)} downloads
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px] ${tone}`}
                  >
                    {delta}
                  </span>
                </button>
              );
            })}

            {canScanLive && (
              <button
                type="button"
                disabled={liveScanLoading}
                onClick={() => onScanLiveHf(trimmed)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[12.5px] font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{
                  backgroundColor: "var(--hidden-bg)",
                  color: "var(--hidden-fg)",
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    Scan <strong className="font-semibold">{trimmed}</strong> live on Hugging Face
                  </span>
                </span>
                <span className="font-mono text-[11px]">↵</span>
              </button>
            )}

            {trimmed && searchHits.length === 0 && !canScanLive && !liveScanLoading && (
              <div
                className="px-3 py-3 text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                No matching model in local database. Paste{" "}
                <span className="font-mono">org/model</span> to scan live from Hugging Face.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Theme Switch + Single Cypher Toggle */}
      <div className="flex shrink-0 items-center gap-2">
        <div
          role="group"
          aria-label="Color theme"
          className="inline-flex items-center rounded-md border p-0.5 select-none"
          style={{
            backgroundColor: "var(--bg-subtle)",
            borderColor: "var(--border-hairline)",
          }}
        >
          <button
            type="button"
            onClick={() => onThemeChange("light")}
            aria-pressed={theme === "light"}
            title="Light theme"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium transition-colors"
            style={
              theme === "light"
                ? {
                    backgroundColor: "var(--bg-surface)",
                    color: "var(--ink-primary)",
                  }
                : { color: "var(--ink-secondary)" }
            }
          >
            <Sun className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Paper</span>
          </button>
          <button
            type="button"
            onClick={() => onThemeChange("dark")}
            aria-pressed={theme === "dark"}
            title="Dark theme"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium transition-colors"
            style={
              theme === "dark"
                ? {
                    backgroundColor: "var(--bg-surface)",
                    color: "var(--ink-primary)",
                  }
                : { color: "var(--ink-secondary)" }
            }
          >
            <Moon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Graphite</span>
          </button>
        </div>

        <span
          className="h-5 w-px"
          style={{ backgroundColor: "var(--border-hairline)" }}
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onTogglePlayground}
          aria-pressed={playgroundOpen}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-subtle)]"
          style={
            playgroundOpen
              ? {
                  backgroundColor: "var(--ink-primary)",
                  borderColor: "var(--ink-primary)",
                  color: "var(--bg-surface)",
                }
              : {
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-primary)",
                }
          }
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Cypher</span>
        </button>
      </div>
    </header>
  );
}
