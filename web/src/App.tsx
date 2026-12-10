import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AuditInspector } from "./components/AuditInspector";
import { CypherPlayground } from "./components/CypherPlayground";
import {
  HallOfDivergence,
  type ExplorerTab,
} from "./components/HallOfDivergence";
import { KpiHeader, type UiTheme } from "./components/KpiHeader";
import { LineageCanvas } from "./components/LineageCanvas";
import { scanHuggingFaceLive } from "./lib/hfLiveScanner";
import { RelateWasmClient } from "./lib/relateClient";
import type {
  AuditGraphPayload,
  CaseStudyRow,
  CypherResult,
  GraphNodeData,
  KpiStats,
  SearchHit,
} from "./types/graph";

const INITIAL_MODEL_ID = "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF";

function readInitialTheme(): UiTheme {
  try {
    const saved = localStorage.getItem("licensehop-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage access restrictions
  }
  return "light";
}

export function App() {
  const clientRef = useRef<RelateWasmClient | null>(null);

  const [theme, setTheme] = useState<UiTheme>(readInitialTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [bootStage, setBootStage] = useState("Loading local database…");
  const [bootPercent, setBootPercent] = useState(5);
  const [bootError, setBootError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const [stats, setStats] = useState<KpiStats | null>(null);
  const [activeTab, setActiveTab] = useState<ExplorerTab>("featured");
  const [caseRows, setCaseRows] = useState<CaseStudyRow[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);

  const [audit, setAudit] = useState<AuditGraphPayload | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeData | null>(null);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);

  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const [syncedCypher, setSyncedCypher] = useState("");
  const [syncedParams, setSyncedParams] = useState<Record<string, unknown> | null>(null);

  const [liveScanLoading, setLiveScanLoading] = useState(false);
  const [liveScanStatus, setLiveScanStatus] = useState<string | null>(null);
  const [liveScanError, setLiveScanError] = useState<string | null>(null);

  // Sync color-scheme meta + localStorage
  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute("content", theme);
    }
    try {
      localStorage.setItem("licensehop-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // '[' shortcut to collapse/expand sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "[") {
        setSidebarCollapsed((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const loadAudit = useCallback(async (modelId: string) => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const payload = await client.auditGraph(modelId);
      setAudit(payload);
      setSelectedNode(payload.focusModel);
      setHighlightedNodeId(null);
      setSyncedCypher(payload.cypher);
      setSyncedParams(payload.params);
    } catch (err) {
      setLiveScanError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadTab = useCallback(async (tab: ExplorerTab) => {
    setActiveTab(tab);
    if (tab === "featured") return;
    const client = clientRef.current;
    if (!client) return;
    const res = await client.listCaseStudies(tab);
    setCaseRows(res.rows);
  }, []);

  useEffect(() => {
    const client = new RelateWasmClient();
    clientRef.current = client;
    client.onProgress((evt) => {
      setBootStage(evt.stage);
      setBootPercent(evt.percent);
    });

    let cancelled = false;
    (async () => {
      try {
        const kpi = await client.init();
        if (cancelled) return;
        setStats(kpi);
        const [tabRes, initialAudit] = await Promise.all([
          client.listCaseStudies("weight"),
          client.auditGraph(INITIAL_MODEL_ID),
        ]);
        if (cancelled) return;
        setCaseRows(tabRes.rows);
        setAudit(initialAudit);
        setSelectedNode(initialAudit.focusModel);
        setSyncedCypher(initialAudit.cypher);
        setSyncedParams(initialAudit.params);
        setReady(true);
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      cancelled = true;
      client.terminate();
      clientRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const trimmed = searchQuery.trim();
    setLiveScanError(null);
    if (!trimmed) {
      setSearchHits([]);
      return;
    }

    const timer = window.setTimeout(() => {
      const client = clientRef.current;
      if (!client) return;
      void client.searchModels(trimmed, 15).then((res) => {
        setSearchHits(res.hits);
      });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [ready, searchQuery]);

  const handleLiveScan = useCallback(async (repoId: string) => {
    const client = clientRef.current;
    if (!client) return;
    setLiveScanLoading(true);
    setLiveScanError(null);
    setLiveScanStatus(`Scanning ${repoId} on Hugging Face…`);
    try {
      const subgraph = await scanHuggingFaceLive(repoId, 4, (msg) =>
        setLiveScanStatus(msg),
      );
      setLiveScanStatus("Computing license lineage…");
      const res = await client.ingestLiveSubgraph(subgraph);
      setStats(res.stats);
      setAudit(res.audit);
      setSelectedNode(res.audit.focusModel);
      setSyncedCypher(res.audit.cypher);
      setSyncedParams(res.audit.params);
      setLiveScanStatus(
        `Scanned ${subgraph.models.length} model(s) and ${subgraph.lineageEdges.length} edge(s).`,
      );
    } catch (err) {
      setLiveScanError(err instanceof Error ? err.message : String(err));
      setLiveScanStatus(null);
    } finally {
      setLiveScanLoading(false);
    }
  }, []);

  const handleRunCypher = useCallback(
    async (
      statement: string,
      params: Record<string, unknown> | null,
    ): Promise<CypherResult> => {
      const client = clientRef.current;
      if (!client) {
        throw new Error("Relate WASM client not ready");
      }
      return client.runCypher(statement, params);
    },
    [],
  );

  if (bootError) {
    return (
      <div
        className="flex min-h-screen items-center justify-center p-6"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <div
          className="max-w-lg rounded-lg border p-6 text-[13px]"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-fg)",
          }}
        >
          <h1 className="m-0 text-[15px] font-semibold">
            Database initialization failed
          </h1>
          <p className="mt-2 mb-0 whitespace-pre-wrap font-mono text-[12px]">
            {bootError}
          </p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center p-6"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <div
          className="w-full max-w-md rounded-lg border p-6"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-hairline)",
            boxShadow: "var(--shadow-float)",
          }}
        >
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
              style={{
                backgroundColor: "var(--ink-primary)",
                color: "var(--bg-surface)",
              }}
              aria-hidden="true"
            >
              <svg
                width="18"
                height="18"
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
            <div>
              <h1
                className="m-0 text-[15px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--ink-primary)" }}
              >
                LicenseHop
              </h1>
              <p
                className="m-0 text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                Loading local model lineage database
              </p>
            </div>
          </div>

          <div
            className="mt-5 h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--bg-subtle)" }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${bootPercent}%`,
                backgroundColor: "var(--ink-primary)",
              }}
            />
          </div>
          <div
            className="mt-2.5 flex items-center justify-between text-[12px]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {bootStage}
            </span>
            <span className="tabular-nums font-mono text-[11.5px]">
              {bootPercent}%
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      <KpiHeader
        theme={theme}
        onThemeChange={setTheme}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        playgroundOpen={playgroundOpen}
        onTogglePlayground={() => setPlaygroundOpen((o) => !o)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchHits={searchHits}
        onSelectModel={(id) => void loadAudit(id)}
        liveScanLoading={liveScanLoading}
        liveScanStatus={liveScanStatus}
        liveScanError={liveScanError}
        onScanLiveHf={(repo) => void handleLiveScan(repo)}
      />

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <HallOfDivergence
          collapsed={sidebarCollapsed}
          stats={stats}
          activeTab={activeTab}
          onTabChange={(tab) => void loadTab(tab)}
          rows={caseRows}
          selectedModelId={audit?.focusModel.id ?? null}
          onSelectModel={(id) => void loadAudit(id)}
        />

        <LineageCanvas
          audit={audit}
          theme={theme}
          selectedNodeId={selectedNode?.id ?? null}
          highlightedNodeId={highlightedNodeId}
          onSelectNode={setSelectedNode}
          onFocusModel={(id) => void loadAudit(id)}
        />

        <AuditInspector
          audit={audit}
          selectedNode={selectedNode}
          onSelectModel={(id) => void loadAudit(id)}
          onSelectNode={setSelectedNode}
          onHoverNode={setHighlightedNodeId}
        />
      </main>

      <CypherPlayground
        open={playgroundOpen}
        onClose={() => setPlaygroundOpen(false)}
        syncedCypher={syncedCypher}
        syncedParams={syncedParams}
        onRunCypher={handleRunCypher}
      />
    </div>
  );
}

export default App;
