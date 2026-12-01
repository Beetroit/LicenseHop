import { useCallback, useEffect, useRef, useState } from "react";
import { Dna, Loader2 } from "lucide-react";
import { AuditInspector } from "./components/AuditInspector";
import { CypherPlayground } from "./components/CypherPlayground";
import { HallOfDivergence } from "./components/HallOfDivergence";
import { KpiHeader } from "./components/KpiHeader";
import { LineageCanvas } from "./components/LineageCanvas";
import { scanHuggingFaceLive } from "./lib/hfLiveScanner";
import { RelateWasmClient } from "./lib/relateClient";
import type {
  AuditGraphPayload,
  CaseStudyRow,
  CaseStudyTab,
  CypherResult,
  GraphNodeData,
  KpiStats,
  SearchHit,
} from "./types/graph";

const INITIAL_MODEL_ID = "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF";

export function App() {
  const clientRef = useRef<RelateWasmClient | null>(null);

  const [bootStage, setBootStage] = useState("Booting Relate WASM worker…");
  const [bootPercent, setBootPercent] = useState(5);
  const [bootError, setBootError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const [stats, setStats] = useState<KpiStats | null>(null);
  const [activeTab, setActiveTab] = useState<CaseStudyTab>("weight");
  const [caseRows, setCaseRows] = useState<CaseStudyRow[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchMs, setSearchMs] = useState<number | null>(null);

  const [audit, setAudit] = useState<AuditGraphPayload | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeData | null>(null);
  const [lastQueryMs, setLastQueryMs] = useState<number | null>(null);

  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const [syncedCypher, setSyncedCypher] = useState("");
  const [syncedParams, setSyncedParams] = useState<Record<string, unknown> | null>(null);

  const [liveScanLoading, setLiveScanLoading] = useState(false);
  const [liveScanStatus, setLiveScanStatus] = useState<string | null>(null);
  const [liveScanError, setLiveScanError] = useState<string | null>(null);

  const loadAudit = useCallback(async (modelId: string) => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const payload = await client.auditGraph(modelId);
      setAudit(payload);
      setSelectedNode(payload.focusModel);
      setLastQueryMs(payload.elapsedMs);
      setSyncedCypher(payload.cypher);
      setSyncedParams(payload.params);
    } catch (err) {
      setLiveScanError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadTab = useCallback(async (tab: CaseStudyTab) => {
    const client = clientRef.current;
    if (!client) return;
    setActiveTab(tab);
    const res = await client.listCaseStudies(tab);
    setCaseRows(res.rows);
    setLastQueryMs(res.elapsedMs);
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
        setLastQueryMs(initialAudit.elapsedMs);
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
      setSearchMs(null);
      return;
    }

    const timer = window.setTimeout(() => {
      const client = clientRef.current;
      if (!client) return;
      void client.searchModels(trimmed, 15).then((res) => {
        setSearchHits(res.hits);
        setSearchMs(res.elapsedMs);
        setLastQueryMs(res.elapsedMs);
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
      setLiveScanStatus("Propagating licenses in Relate WASM…");
      const res = await client.ingestLiveSubgraph(subgraph);
      setStats(res.stats);
      setAudit(res.audit);
      setSelectedNode(res.audit.focusModel);
      setLastQueryMs(res.audit.elapsedMs);
      setSyncedCypher(res.audit.cypher);
      setSyncedParams(res.audit.params);
      setLiveScanStatus(
        `Scanned ${subgraph.models.length} model(s) & ${subgraph.lineageEdges.length} edge(s) into Relate WASM!`,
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
      const res = await client.runCypher(statement, params);
      setLastQueryMs(res.elapsedMs);
      return res;
    },
    [],
  );

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090d16] p-6">
        <div className="max-w-lg rounded-lg border border-red-500/40 bg-red-500/10 p-6 font-mono text-xs text-red-200">
          <h1 className="text-sm font-bold text-red-100">
            Relate WASM Initialization Failed
          </h1>
          <p className="mt-2 whitespace-pre-wrap text-red-300">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="forensic-grid flex min-h-screen flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#0b1120]/95 p-6 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Dna className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-mono text-sm font-bold text-slate-100">
                ModelDNA · Forensic AI-BOM Lab
              </h1>
              <p className="font-mono text-[11px] text-emerald-400">
                Hydrating Relate WASM in Web Worker (Zero Server)
              </p>
            </div>
          </div>

          <div className="mt-5 h-2 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${bootPercent}%` }}
            />
          </div>
          <div className="mt-2.5 flex items-center justify-between font-mono text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              {bootStage}
            </span>
            <span>{bootPercent}%</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#090d16] text-slate-100">
      <KpiHeader
        stats={stats}
        lastQueryMs={lastQueryMs}
        playgroundOpen={playgroundOpen}
        onTogglePlayground={() => setPlaygroundOpen((o) => !o)}
      />

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <HallOfDivergence
          activeTab={activeTab}
          onTabChange={(tab) => void loadTab(tab)}
          rows={caseRows}
          selectedModelId={audit?.focusModel.id ?? null}
          onSelectModel={(id) => void loadAudit(id)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchHits={searchHits}
          searchMs={searchMs}
          liveScanLoading={liveScanLoading}
          liveScanStatus={liveScanStatus}
          liveScanError={liveScanError}
          onScanLiveHf={(repo) => void handleLiveScan(repo)}
        />

        <LineageCanvas
          audit={audit}
          selectedNodeId={selectedNode?.id ?? null}
          onSelectNode={setSelectedNode}
          onFocusModel={(id) => void loadAudit(id)}
        />

        <AuditInspector
          audit={audit}
          selectedNode={selectedNode}
          onSelectModel={(id) => void loadAudit(id)}
        />
      </main>

      <CypherPlayground
        open={playgroundOpen}
        onToggle={() => setPlaygroundOpen((o) => !o)}
        syncedCypher={syncedCypher}
        syncedParams={syncedParams}
        onRunCypher={handleRunCypher}
      />
    </div>
  );
}

export default App;
