import { useEffect, useState } from "react";
import { Code2, Play, Table2, X } from "lucide-react";
import type { CypherResult } from "../types/graph";

interface PresetQuery {
  label: string;
  cypher: string;
  params: Record<string, unknown> | null;
}

const PRESET_QUERIES: PresetQuery[] = [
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
    label: "Hidden Parents",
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
    label: "Top Impact",
    cypher: `MATCH (anc:Model)<-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..6]-(desc:Model)
RETURN anc.id AS ancestor, anc.declared_license AS license,
       count(DISTINCT desc) AS downstream_models
ORDER BY downstream_models DESC
LIMIT 15`,
    params: null,
  },
  {
    label: "Clean Swaps",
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
  onClose: () => void;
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
  onClose,
  syncedCypher,
  syncedParams,
  onRunCypher,
}: CypherPlaygroundProps) {
  const [query, setQuery] = useState(syncedCypher || PRESET_QUERIES[0].cypher);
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

  if (!open) {
    return null;
  }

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
          throw new Error('Parameters must be a JSON object (e.g. {"model_id": "..."}).');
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
    <section
      aria-label="Cypher 25 query drawer"
      className="z-20 flex h-[276px] shrink-0 flex-col border-t"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-strong)",
      }}
    >
      {/* Drawer Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex items-center gap-3">
          <span
            className="text-[12.5px] font-semibold"
            style={{ color: "var(--ink-primary)" }}
          >
            Cypher 25 · Relate WASM
          </span>
          {result && !result.error && (
            <span
              className="tabular-nums font-mono text-[11.5px]"
              style={{ color: "var(--safe-fg)" }}
            >
              {result.elapsedMs.toFixed(1)} ms · {result.rows.length}{" "}
              {result.rows.length === 1 ? "row" : "rows"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PRESET_QUERIES.map((preset) => (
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
              className="rounded border px-2 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-subtle)]"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface)",
                color: "var(--ink-secondary)",
              }}
            >
              {preset.label}
            </button>
          ))}

          <span
            className="mx-0.5 h-4 w-px"
            style={{ backgroundColor: "var(--border-hairline)" }}
            aria-hidden="true"
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Cypher drawer"
            className="inline-flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-[var(--bg-subtle)]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Editor + Results Split */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        {/* Query Editor */}
        <div
          className="flex min-h-0 flex-col gap-2 border-b p-3 lg:border-r lg:border-b-0"
          style={{ borderColor: "var(--border-hairline)" }}
        >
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
            aria-label="Cypher query statement"
            className="min-h-0 flex-1 resize-y rounded-md border p-2.5 font-mono text-[11.5px] leading-relaxed focus:outline-none"
            style={{
              backgroundColor: "var(--bg-canvas)",
              borderColor: "var(--border-hairline)",
              color: "var(--ink-primary)",
            }}
          />
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={paramsJson}
              onChange={(e) => setParamsJson(e.target.value)}
              placeholder='JSON params, e.g. {"model_id": "..."}'
              aria-label="Query JSON parameters"
              className="h-8 flex-1 rounded-md border px-2.5 font-mono text-[11.5px] focus:outline-none"
              style={{
                backgroundColor: "var(--bg-canvas)",
                borderColor: "var(--border-hairline)",
                color: "var(--ink-primary)",
              }}
            />
            <button
              type="button"
              disabled={running}
              onClick={() => void execute()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: "var(--ink-primary)",
                color: "var(--bg-surface)",
              }}
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{running ? "Running…" : "Run (⌘↵)"}</span>
            </button>
          </div>
        </div>

        {/* Results Pane */}
        <div className="flex min-h-0 flex-col p-3">
          <div className="mb-2 flex items-center justify-between">
            <span
              className="text-[12px] font-semibold"
              style={{ color: "var(--ink-secondary)" }}
            >
              Output
            </span>
            <div
              role="group"
              aria-label="Result format"
              className="inline-flex items-center rounded border p-0.5"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <button
                type="button"
                aria-pressed={viewMode === "table"}
                onClick={() => setViewMode("table")}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium"
                style={
                  viewMode === "table"
                    ? { backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }
                    : { color: "var(--ink-secondary)" }
                }
              >
                <Table2 className="h-3 w-3" />
                Table
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "json"}
                onClick={() => setViewMode("json")}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium"
                style={
                  viewMode === "json"
                    ? { backgroundColor: "var(--bg-surface)", color: "var(--ink-primary)" }
                    : { color: "var(--ink-secondary)" }
                }
              >
                <Code2 className="h-3 w-3" />
                JSON
              </button>
            </div>
          </div>

          <div
            className="min-h-0 flex-1 overflow-auto rounded-md border"
            style={{
              backgroundColor: "var(--bg-canvas)",
              borderColor: "var(--border-hairline)",
            }}
          >
            {localError || result?.error ? (
              <pre
                className="m-0 whitespace-pre-wrap p-3 font-mono text-[11.5px]"
                style={{ color: "var(--danger-fg)" }}
              >
                {localError ?? result?.error}
              </pre>
            ) : !result ? (
              <div
                className="flex h-full items-center justify-center p-4 text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                Run a query (⌘/Ctrl+Enter) or pick a preset above.
              </div>
            ) : viewMode === "json" ? (
              <pre
                className="m-0 p-2.5 font-mono text-[11px]"
                style={{ color: "var(--ink-primary)" }}
              >
                {JSON.stringify(result.rows, null, 2)}
              </pre>
            ) : (
              <table className="w-full border-collapse text-left text-[11.5px]">
                <thead
                  className="sticky top-0"
                  style={{ backgroundColor: "var(--bg-surface)" }}
                >
                  <tr>
                    {result.columns.map((col) => (
                      <th
                        key={col}
                        className="border-b px-2.5 py-1.5 font-semibold"
                        style={{
                          borderColor: "var(--border-hairline)",
                          color: "var(--ink-secondary)",
                        }}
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
                      className="border-b transition-colors hover:bg-[var(--bg-subtle)]"
                      style={{ borderColor: "var(--border-hairline)" }}
                    >
                      {result.columns.map((col) => (
                        <td
                          key={col}
                          className="max-w-[260px] truncate px-2.5 py-1.5 font-mono text-[11px]"
                          style={{ color: "var(--ink-primary)" }}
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
    </section>
  );
}
