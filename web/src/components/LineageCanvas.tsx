import { useEffect, useRef, useState } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import dagre from "cytoscape-dagre";
import { ArrowDownUp, ArrowLeftRight, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import type { AuditGraphPayload, GraphNodeData } from "../types/graph";

cytoscape.use(dagre);

interface LineageCanvasProps {
  audit: AuditGraphPayload | null;
  selectedNodeId: string | null;
  onSelectNode: (node: GraphNodeData) => void;
  onFocusModel: (modelId: string) => void;
}

function tierColor(tier: string): string {
  switch (tier) {
    case "permissive":
      return "#10b981";
    case "non_commercial":
      return "#ef4444";
    case "copyleft":
    case "custom_restrictive":
      return "#f59e0b";
    default:
      return "#64748b";
  }
}

export function LineageCanvas({
  audit,
  selectedNodeId,
  onSelectNode,
  onFocusModel,
}: LineageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const [rankDir, setRankDir] = useState<"TB" | "LR">("TB");

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !audit) return;

    const nodeLookup = new Map<string, GraphNodeData>();
    for (const n of audit.nodes) {
      nodeLookup.set(n.id, n);
    }

    const elements: ElementDefinition[] = [
      ...audit.nodes.map((n) => ({
        data: {
          id: n.id,
          label: `${n.label}\n[${n.declaredLicense}${n.hasDivergence ? ` → ${n.concludedLicense}` : ""}]`,
          kind: n.kind,
          color: tierColor(n.concludedTier),
          isFocus: n.isFocus ? "yes" : "no",
          inConflict: n.inConflictPath ? "yes" : "no",
        },
      })),
      ...audit.edges.map((e) => ({
        data: {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.undeclared
            ? `UNDECLARED · ${e.evidenceSource}`
            : e.relType,
          undeclared: e.undeclared ? "yes" : "no",
          inConflict: e.inConflictPath ? "yes" : "no",
          isDataset: e.relType === "TRAINED_ON" ? "yes" : "no",
        },
      })),
    ];

    const cy = cytoscape({
      container,
      elements,
      minZoom: 0.25,
      maxZoom: 2.5,
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            width: 196,
            height: 46,
            "text-max-width": "182px",
            "background-color": "#0f172a",
            "border-width": 2,
            "border-color": "data(color)",
            label: "data(label)",
            "text-wrap": "wrap",
            "text-valign": "center",
            "text-halign": "center",
            color: "#e2e8f0",
            "font-family": "JetBrains Mono, monospace",
            "font-size": 10,
            "line-height": 1.35,
          },
        },
        {
          selector: 'node[kind = "Dataset"]',
          style: {
            shape: "hexagon",
            "background-color": "#131c31",
            padding: "12px",
          },
        },
        {
          selector: 'node[inConflict = "yes"]',
          style: {
            "border-width": 3,
            "border-color": "#ef4444",
            "background-color": "#261119",
          },
        },
        {
          selector: 'node[isFocus = "yes"]',
          style: {
            "border-width": 3.5,
            "background-color": "#111c33",
            "font-weight": "bold",
          },
        },
        {
          selector: "node:selected",
          style: {
            "border-width": 4,
            "border-color": "#38bdf8",
          },
        },
        {
          selector: "edge",
          style: {
            width: 2,
            "curve-style": "bezier",
            "target-arrow-shape": "triangle",
            "line-color": "#475569",
            "target-arrow-color": "#475569",
            label: "data(label)",
            "font-family": "JetBrains Mono, monospace",
            "font-size": 8.5,
            color: "#94a3b8",
            "text-background-color": "#090d16",
            "text-background-opacity": 0.9,
            "text-background-padding": "2px",
            "text-rotation": "autorotate",
          },
        },
        {
          selector: 'edge[isDataset = "yes"]',
          style: {
            "line-style": "dotted",
            "line-color": "#f59e0b",
            "target-arrow-color": "#f59e0b",
            color: "#fcd34d",
          },
        },
        {
          selector: 'edge[inConflict = "yes"]',
          style: {
            width: 3.5,
            "line-color": "#ef4444",
            "target-arrow-color": "#ef4444",
            color: "#fca5a5",
          },
        },
        {
          selector: 'edge[undeclared = "yes"]',
          style: {
            width: 3.5,
            "line-style": "dashed",
            "line-dash-pattern": [8, 4],
            "line-color": "#a855f7",
            "target-arrow-color": "#a855f7",
            color: "#e9d5ff",
            "font-weight": "bold",
          },
        },
      ],
      layout: {
        name: "dagre",
        rankDir,
        nodeSep: 48,
        rankSep: 78,
        padding: 36,
      } as cytoscape.LayoutOptions,
    });

    cy.on("tap", "node", (evt) => {
      const id = String(evt.target.id());
      const node = nodeLookup.get(id);
      if (node) onSelectNode(node);
    });

    cy.on("dbltap", "node", (evt) => {
      const id = String(evt.target.id());
      const node = nodeLookup.get(id);
      if (node && node.kind === "Model" && !node.isFocus) {
        onFocusModel(node.id);
      }
    });

    cyRef.current = cy;

    const ro = new ResizeObserver(() => {
      cy.resize();
      cy.fit(undefined, 36);
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [audit, rankDir, onSelectNode, onFocusModel]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !selectedNodeId) return;
    cy.nodes().unselect();
    cy.getElementById(selectedNodeId).select();
  }, [selectedNodeId]);

  return (
    <section className="forensic-grid relative flex min-h-[360px] flex-1 flex-col overflow-hidden">
      {/* Canvas Toolbar */}
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-slate-800/90 bg-[#0b1120]/90 px-2.5 py-1.5 font-mono text-[11px] backdrop-blur">
          <span className="font-semibold text-slate-200">
            {audit ? audit.focusModel.id : "Select a model"}
          </span>
          {audit && (
            <span className="text-slate-500">
              · {audit.nodes.length} nodes · {audit.edges.length} edges ·{" "}
              <span className="text-emerald-400">
                {audit.elapsedMs.toFixed(1)} ms
              </span>
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-md border border-slate-800/90 bg-[#0b1120]/90 p-1 backdrop-blur">
          <button
            type="button"
            onClick={() => setRankDir((d) => (d === "TB" ? "LR" : "TB"))}
            className="flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] text-slate-300 hover:bg-slate-800"
            title="Toggle Top-Down / Left-to-Right DAG"
          >
            {rankDir === "TB" ? (
              <ArrowDownUp className="h-3 w-3" />
            ) : (
              <ArrowLeftRight className="h-3 w-3" />
            )}
            <span>{rankDir === "TB" ? "Top-Down" : "Left-Right"}</span>
          </button>
          <button
            type="button"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.2)}
            className="rounded p-1 text-slate-300 hover:bg-slate-800"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.8)}
            className="rounded p-1 text-slate-300 hover:bg-slate-800"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cyRef.current?.fit(undefined, 36)}
            className="rounded p-1 text-slate-300 hover:bg-slate-800"
            aria-label="Fit graph"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Cytoscape Mount */}
      <div ref={containerRef} className="h-full w-full flex-1" />

      {/* Bottom-Left Forensic Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-md border border-slate-800/90 bg-[#0b1120]/90 px-3 py-1.5 font-mono text-[10px] text-slate-300 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-emerald-400 bg-emerald-500/20" />
          Permissive
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-amber-400 bg-amber-500/20" />
          Custom/Copyleft
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-red-400 bg-red-500/30" />
          NC Divergence Path
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-t-2 border-dashed border-purple-400" />
          Undeclared Config Parent
        </span>
        <span className="text-slate-500">· Double-click any model to pivot</span>
      </div>
    </section>
  );
}
