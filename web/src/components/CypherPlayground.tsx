import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Code2, Play, Table2, Zap } from "lucide-react";
import type { CypherResult } from "../types/graph";

interface PresetQuery {
  label: string;
  cypher: string;
  params: Record<string, unknown> | null;
}

const JUDGE_PRESETS: PresetQuery[] = [
  {
    label: "4-Hop NC Chain",
    cypher: `MATCH (m:Model {id: 'mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF'})
MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..6]->(anc:Model)
MATCH (anc)-[:DECLARES_LICENSE]->(l:License)
WHERE l.tier = 'non_commercial'
RETURN m.id AS model, m.declared_license AS declared, l.spdx_id AS upstream_license,
       length(p) AS hops, [n IN nodes(p) | n.id] AS chain
ORDER BY hops ASC LIMIT 5`,
    params: null,
  },
  {
    label: "Undeclared Parents",
    cypher: `MATCH (m:Model)-[r:MERGED_FROM|ADAPTER_OF]->(p:Model)
WHERE r.undeclared = true
RETURN m.id AS model, m.downloads AS downloads, type(r) AS rel,
       p.id AS hidden_parent, r.evidence_source AS config_file,
       m.declared_license AS model_lic, p.declared_license AS parent_lic
ORDER BY m.downloads DESC
LIMIT 15`,
    params: null,
  },
  {
    label: "Top Chokepoints",
    cypher: `MATCH (anc:Model)<-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..6]-(desc:Model)
RETURN anc.id AS ancestor, anc.declared_license AS license,
       count(DISTINCT desc) AS blast_radius
ORDER BY blast_radius DESC
LIMIT 15`,
    params: null,
  },
  {
    label: "Clean GGUF Swaps",
    cypher: `CALL db.index.fulltext.queryNodes('model_text', 'abliterated gguf') YIELD node AS m, score
WHERE m.has_divergence = false
  AND m.concluded_tier = 'permissive'
  AND m.has_pickle = false
RETURN m.id AS model, m.concluded_license AS license,
       m.downloads AS downloads, score
ORDER BY score DESC, m.downloads DESC
LIMIT 10`,
    params: null,
  },
];

interface CypherPlaygroundProps {
  open: boolean;
  onToggle: () => void;
  syncedCypher: string;
  syncedParams: Record<string, unknown> | null;
  onRunCypher: (
    statement: string,
    params: Record<string, unknown> | null,
  ) => Promise<CypherResult>;
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function CypherPlayground({
  open,
  onToggle,
  syncedCypher,
  syncedParams,
  onRunCypher,
}: CypherPlaygroundProps) {
  const [query, setQuery] = useState(syncedCypher || JUDGE_PRESETS[0].cypher);
  const [paramsJson, setParamsJson] = useState(
    syncedParams ? JSON.stringify(syncedParams) : "",
  );
  const [result, setResult] = useState<CypherResult | null>(null);
  const [running, setRunning] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "json">("table");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (syncedCypher) {
      setQuery(syncedCypher);
      setParamsJson(syncedParams ? JSON.stringify(syncedParams) : "");
    }
  }, [syncedCypher, syncedParams]);

  const execute = async (
    stmt = query,
    rawParams = paramsJson,
  ): Promise<void> => {
    setRunning(true);
    setLocalError(null);
    try {
      let parsedParams: Record<string, unknown> | null = null;
      if (rawParams.trim()) {
        const parsed = JSON.parse(rawParams) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("Parameters must be a JSON object (e.g. {\"model_id\": \"...\"}).");
        }
        parsedParams = parsed as Record<string, unknown>;
      }
      const res = await onRunCypher(stmt, parsedParams);
      setResult(res);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="border-t border-slate-800/90 bg-[#0b1120]">
      {/* Drawer Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <button
          type="button"
          onClick={onToggle}
          className="flex items-center gap-2 font-mono text-xs font-semibold text-slate-200 hover:text-emerald-300"
        >
          {open ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          )}
          <span>Live Cypher 25 Playground (Relate WASM)</span>
          {result && !result.error && (
            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
              <Zap className="h-3 w-3" />
              {result.elapsedMs.toFixed(1)} ms · {result.rows.length} row(s)
            </span>
          )}
        </button>

        {open && (
          <div className="flex flex-wrap items-center gap-1.5">
            {JUDGE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setQuery(preset.cypher);
                  setParamsJson(preset.params ? JSON.stringify(preset.params) : "");
                  void execute(
                    preset.cypher,
                    preset.params ? JSON.stringify(preset.params) : "",
                  );
                }}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-emerald-500/50 hover:text-emerald-200"
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="grid h-[270px] grid-cols-1 border-t border-slate-800/90 lg:grid-cols-2">
          {/* Editor Pane */}
          <div className="flex flex-col border-b border-slate-800/90 p-2.5 lg:border-r lg:border-b-0">
            <textarea
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void execute();
                }
              }}
              spellCheck={false}
              className="flex-1 resize-none rounded border border-slate-800 bg-[#090d16] p-2.5 font-mono text-xs leading-relaxed text-emerald-100 focus:border-emerald-500/50 focus:outline-none"
            />
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={paramsJson}
                onChange={(e) => setParamsJson(e.target.value)}
                placeholder='Optional JSON params, e.g. {"model_id": "..."}'
                className="flex-1 rounded border border-slate-800 bg-[#090d16] px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-slate-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={running}
                onClick={() => void execute()}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 font-mono text-xs font-semibold text-slate-950 transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{running ? "Running…" : "Run in WASM (⌘↵)"}</span>
              </button>
            </div>
          </div>

          {/* Results Pane */}
          <div className="flex flex-col overflow-hidden p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Output
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] ${
                    viewMode === "table"
                      ? "bg-slate-800 text-emerald-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Table2 className="h-3 w-3" />
                  Table
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("json")}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] ${
                    viewMode === "json"
                      ? "bg-slate-800 text-emerald-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  JSON
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto rounded border border-slate-800 bg-[#090d16]">
              {localError || result?.error ? (
                <pre className="p-3 font-mono text-xs whitespace-pre-wrap text-red-300">
                  {localError ?? result?.error}
                </pre>
              ) : !result ? (
                <div className="flex h-full items-center justify-center font-mono text-xs text-slate-500">
                  Press Run in WASM (⌘/Ctrl+Enter) or click a preset query.
                </div>
              ) : viewMode === "json" ? (
                <pre className="p-2.5 font-mono text-[11px] text-slate-200">
                  {JSON.stringify(result.rows, null, 2)}
                </pre>
              ) : (
                <table className="w-full border-collapse text-left font-mono text-[11px]">
                  <thead className="sticky top-0 bg-slate-900 text-slate-300">
                    <tr>
                      {result.columns.map((col) => (
                        <th
                          key={col}
                          className="border-b border-slate-800 px-2.5 py-1.5 font-semibold"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, idx) => (
                      <tr
                        key={idx}
                        className="border-b border-slate-900 hover:bg-slate-900/60"
                      >
                        {result.columns.map((col) => (
                          <td
                            key={col}
                            className="max-w-[260px] truncate px-2.5 py-1.5 text-slate-200"
                            title={formatCell(row[col])}
                          >
                            {formatCell(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
