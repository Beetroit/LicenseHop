import { useEffect, useMemo, useRef, useState } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import dagre from "cytoscape-dagre";
import {
  ArrowDownUp,
  ArrowLeftRight,
  Database,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { humanRelLabel } from "../lib/licenseScale";
import type { AuditGraphPayload, GraphNodeData } from "../types/graph";
import type { UiTheme } from "./KpiHeader";

cytoscape.use(dagre);

interface LineageCanvasProps {
  audit: AuditGraphPayload | null;
  theme: UiTheme;
  selectedNodeId: string | null;
  highlightedNodeId: string | null;
  onSelectNode: (node: GraphNodeData) => void;
  onFocusModel: (modelId: string) => void;
}

interface CanvasPalette {
  safe: string;
  danger: string;
  warn: string;
  hidden: string;
  neutral: string;
  nodeBg: string;
  focusConflictBg: string;
  focusSafeBg: string;
  datasetBg: string;
  textPrimary: string;
  textMuted: string;
  edgeLabelBg: string;
  selectedBorder: string;
  edgeDefault: string;
}

function getPalette(theme: UiTheme): CanvasPalette {
  if (theme === "dark") {
    return {
      safe: "#4ec68e",
      danger: "#f06d6d",
      warn: "#e6a642",
      hidden: "#709ef5",
      neutral: "#6e6a62",
      nodeBg: "#181817",
      focusConflictBg: "#2c1616",
      focusSafeBg: "#14261e",
      datasetBg: "#201f1c",
      textPrimary: "#f0ede6",
      textMuted: "#a9a59b",
      edgeLabelBg: "#111110",
      selectedBorder: "#f0ede6",
      edgeDefault: "#4a4842",
    };
  }
  return {
    safe: "#166443",
    danger: "#b32626",
    warn: "#945206",
    hidden: "#1d4bb8",
    neutral: "#858074",
    nodeBg: "#fdfcfa",
    focusConflictBg: "#fbeaea",
    focusSafeBg: "#e6f3ec",
    datasetBg: "#f7f4ec",
    textPrimary: "#151513",
    textMuted: "#57544c",
    edgeLabelBg: "#f2efe8",
    selectedBorder: "#151513",
    edgeDefault: "#a8a397",
  };
}

function tierColor(tier: string, palette: CanvasPalette): string {
  switch (tier) {
    case "permissive":
      return palette.safe;
    case "non_commercial":
      return palette.danger;
    case "copyleft":
    case "custom_restrictive":
      return palette.warn;
    default:
      return palette.neutral;
  }
}

function truncateLabel(label: string, maxLen = 26): string {
  return label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label;
}

function computeCriticalSets(audit: AuditGraphPayload): {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
} {
  const nodeIds = new Set<string>([audit.focusModel.id]);
  const edgeIds = new Set<string>();

  const edgeLookup = new Map<string, string[]>();
  for (const e of audit.edges) {
    const pairKey = `${e.source}->${e.target}`;
    const list = edgeLookup.get(pairKey) ?? [];
    list.push(e.id);
    edgeLookup.set(pairKey, list);
    if (e.inConflictPath || e.undeclared) {
      nodeIds.add(e.source);
      nodeIds.add(e.target);
      edgeIds.add(e.id);
    }
  }

  for (const n of audit.nodes) {
    if (n.inConflictPath) {
      nodeIds.add(n.id);
    }
  }

  // Include shortest 2 conflict chains cleanly so branches are clear without blowing up
  const topConflicts = [...audit.conflicts]
    .sort((a, b) => a.hops - b.hops)
    .slice(0, 2);

  for (const c of topConflicts) {
    for (let i = 0; i < c.chain.length; i++) {
      const curr = c.chain[i];
      const currId = audit.nodes.some((n) => n.id === curr)
        ? curr
        : `dataset:${curr}`;
      if (audit.nodes.some((n) => n.id === currId)) {
        nodeIds.add(currId);
      }
      if (i + 1 < c.chain.length) {
        const next = c.chain[i + 1];
        const nextId = audit.nodes.some((n) => n.id === next)
          ? next
          : `dataset:${next}`;
        const matched = edgeLookup.get(`${currId}->${nextId}`);
        if (matched) {
          for (const eid of matched) edgeIds.add(eid);
        }
      }
    }
  }

  // If no conflicts exist (clean model), show immediate parents (up to 10 nodes)
  if (nodeIds.size <= 1) {
    for (const e of audit.edges) {
      if (e.source === audit.focusModel.id && nodeIds.size < 10) {
        nodeIds.add(e.target);
        edgeIds.add(e.id);
      }
    }
  }

  // Always keep edges between already-included critical nodes when those edges are conflict/undeclared
  for (const e of audit.edges) {
    if (nodeIds.has(e.source) && nodeIds.has(e.target) && (e.inConflictPath || e.undeclared || edgeIds.size === 0)) {
      edgeIds.add(e.id);
    }
  }

  return { nodeIds, edgeIds };
}

export function LineageCanvas({
  audit,
  theme,
  selectedNodeId,
  highlightedNodeId,
  onSelectNode,
  onFocusModel,
}: LineageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);

  const [rankDir, setRankDir] = useState<"TB" | "LR">("TB");
  const [graphMode, setGraphMode] = useState<"critical" | "full">("critical");
  const [showDatasets, setShowDatasets] = useState(true);
  const [dimUnrelated, setDimUnrelated] = useState(true);

  const criticalSets = useMemo(
    () => (audit ? computeCriticalSets(audit) : { nodeIds: new Set<string>(), edgeIds: new Set<string>() }),
    [audit],
  );

  // Default dense graphs (>10 nodes) to critical path; show compact graphs in full
  useEffect(() => {
    if (!audit) return;
    const shouldFocusCritical =
      audit.nodes.length > 10 && criticalSets.nodeIds.size < audit.nodes.length;
    setGraphMode(shouldFocusCritical ? "critical" : "full");
  }, [audit?.focusModel.id]);

  const hasDatasets = useMemo(
    () => Boolean(audit?.nodes.some((n) => n.kind === "Dataset")),
    [audit],
  );

  const criticalCount = useMemo(() => {
    if (!audit) return 0;
    return audit.nodes.filter(
      (n) => criticalSets.nodeIds.has(n.id) && (showDatasets || n.kind !== "Dataset"),
    ).length;
  }, [audit, criticalSets, showDatasets]);

  const fullCount = useMemo(() => {
    if (!audit) return 0;
    return audit.nodes.filter((n) => showDatasets || n.kind !== "Dataset").length;
  }, [audit, showDatasets]);

  const canToggleScope = criticalCount > 0 && criticalCount < fullCount;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !audit) return;

    const palette = getPalette(theme);
    const nodeLookup = new Map<string, GraphNodeData>();
    for (const n of audit.nodes) {
      nodeLookup.set(n.id, n);
    }

    const effectiveMode = canToggleScope ? graphMode : "full";
    const visibleNodes = audit.nodes.filter((n) => {
      if (!showDatasets && n.kind === "Dataset") return false;
      if (effectiveMode === "critical" && !criticalSets.nodeIds.has(n.id)) return false;
      return true;
    });
    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = audit.edges.filter((e) => {
      if (!visibleNodeIds.has(e.source) || !visibleNodeIds.has(e.target)) return false;
      if (effectiveMode === "critical") {
        return criticalSets.edgeIds.has(e.id) || (criticalSets.nodeIds.has(e.source) && criticalSets.nodeIds.has(e.target));
      }
      return true;
    });

    const isDense = visibleNodes.length > 14;
    const shouldDim = effectiveMode === "full" && dimUnrelated && canToggleScope;

    const elements: ElementDefinition[] = [
      ...visibleNodes.map((n) => {
        const isCritical = criticalSets.nodeIds.has(n.id);
        const licLine =
          n.isFocus && n.hasDivergence
            ? `${n.declaredLicense} → ${n.concludedLicense}`
            : n.kind === "Dataset"
              ? `dataset · ${n.declaredLicense}`
              : n.declaredLicense;
        return {
          data: {
            id: n.id,
            label: `${truncateLabel(n.label, 24)}\n${licLine}`,
            kind: n.kind,
            borderColor: tierColor(n.concludedTier, palette),
            isFocus: n.isFocus ? "yes" : "no",
            inConflict: n.inConflictPath || (n.isFocus && n.hasDivergence) ? "yes" : "no",
            dimmed: shouldDim && !isCritical ? "yes" : "no",
          },
        };
      }),
      ...visibleEdges.map((e) => {
        const isCritical = criticalSets.edgeIds.has(e.id) || e.inConflictPath || e.undeclared;
        const isConflictEdge =
          !e.undeclared &&
          e.relType !== "TRAINED_ON" &&
          (e.inConflictPath ||
            (criticalSets.edgeIds.has(e.id) &&
              audit.conflicts.some((c) => c.category === "WEIGHT_LINEAGE_CONFLICT")));
        const label = e.undeclared
          ? `hidden · ${e.evidenceSource}`
          : !isDense || isCritical
            ? humanRelLabel(e.relType).toLowerCase()
            : "";
        return {
          data: {
            id: e.id,
            source: e.source,
            target: e.target,
            label,
            undeclared: e.undeclared ? "yes" : "no",
            inConflict: isConflictEdge ? "yes" : "no",
            isDataset: e.relType === "TRAINED_ON" ? "yes" : "no",
            dimmed: shouldDim && !isCritical ? "yes" : "no",
          },
        };
      }),
    ];

    const cy = cytoscape({
      container,
      elements,
      minZoom: 0.22,
      maxZoom: 2.4,
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            width: 204,
            height: 52,
            "text-max-width": "188px",
            "background-color": palette.nodeBg,
            "border-width": 1.6,
            "border-color": "data(borderColor)",
            label: "data(label)",
            "text-wrap": "wrap",
            "text-valign": "center",
            "text-halign": "center",
            color: palette.textPrimary,
            "font-family": "IBM Plex Sans, system-ui, sans-serif",
            "font-size": 11,
            "font-weight": 500,
            "line-height": 1.4,
          },
        },
        {
          selector: 'node[kind = "Dataset"]',
          style: {
            shape: "hexagon",
            "background-color": palette.datasetBg,
            padding: "10px",
          },
        },
        {
          selector: 'node[inConflict = "yes"]',
          style: {
            "border-width": 2.2,
            "border-color": palette.danger,
          },
        },
        {
          selector: 'node[isFocus = "yes"]',
          style: {
            "border-width": 2.6,
            "font-weight": 700,
            "background-color": palette.focusSafeBg,
          },
        },
        {
          selector: 'node[isFocus = "yes"][inConflict = "yes"]',
          style: {
            "background-color": palette.focusConflictBg,
          },
        },
        {
          selector: 'node[dimmed = "yes"]',
          style: {
            opacity: 0.26,
          },
        },
        {
          selector: "node:selected",
          style: {
            "border-width": 3,
            "border-color": palette.selectedBorder,
            opacity: 1,
          },
        },
        {
          selector: "node.hovered-from-inspector",
          style: {
            "border-width": 3.2,
            "border-color": palette.selectedBorder,
            opacity: 1,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.5,
            "curve-style": "bezier",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.9,
            "line-color": palette.edgeDefault,
            "target-arrow-color": palette.edgeDefault,
            label: "data(label)",
            "font-family": "IBM Plex Sans, system-ui, sans-serif",
            "font-size": 10,
            color: palette.textMuted,
            "text-background-color": palette.edgeLabelBg,
            "text-background-opacity": 1,
            "text-background-shape": "roundrectangle",
            "text-background-padding": "4px",
            "text-border-width": 1,
            "text-border-color": palette.edgeDefault,
            "text-border-opacity": 0.45,
          },
        },
        {
          selector: 'edge[isDataset = "yes"]',
          style: {
            "line-style": "dotted",
            width: 1.8,
            "line-color": palette.warn,
            "target-arrow-color": palette.warn,
            color: palette.warn,
          },
        },
        {
          selector: 'edge[inConflict = "yes"]',
          style: {
            width: 2.4,
            "line-color": palette.danger,
            "target-arrow-color": palette.danger,
            color: palette.danger,
          },
        },
        {
          selector: 'edge[undeclared = "yes"]',
          style: {
            width: 2.5,
            "line-style": "dashed",
            "line-dash-pattern": [7, 4],
            "line-color": palette.hidden,
            "target-arrow-color": palette.hidden,
            color: palette.hidden,
            "font-family": "IBM Plex Mono, monospace",
            "font-weight": 600,
          },
        },
        {
          selector: 'edge[dimmed = "yes"]',
          style: {
            opacity: 0.2,
          },
        },
      ],
      layout: {
        name: "dagre",
        rankDir,
        nodeSep: 52,
        rankSep: 86,
        edgeSep: 24,
        ranker: "tight-tree",
        edgeWeight: (edge: cytoscape.EdgeSingular) =>
          edge.data("isDataset") === "yes" ? 1 : edge.data("undeclared") === "yes" ? 4 : 6,
        padding: 48,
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

    // Fit comfortably without over-zooming tiny graphs
    if (cy.zoom() > 1.15) {
      cy.zoom(1.05);
      cy.center();
    }

    const ro = new ResizeObserver(() => {
      cy.resize();
      cy.fit(undefined, 48);
      if (cy.zoom() > 1.15) {
        cy.zoom(1.05);
        cy.center();
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [
    audit,
    theme,
    rankDir,
    graphMode,
    showDatasets,
    dimUnrelated,
    canToggleScope,
    criticalSets,
    onSelectNode,
    onFocusModel,
  ]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !selectedNodeId) return;
    cy.nodes().unselect();
    const target = cy.getElementById(selectedNodeId);
    if (target.nonempty()) {
      target.select();
    }
  }, [selectedNodeId]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.nodes().removeClass("hovered-from-inspector");
    if (highlightedNodeId) {
      const direct = cy.getElementById(highlightedNodeId);
      const dsTarget = cy.getElementById(`dataset:${highlightedNodeId}`);
      if (direct.nonempty()) direct.addClass("hovered-from-inspector");
      else if (dsTarget.nonempty()) dsTarget.addClass("hovered-from-inspector");
    }
  }, [highlightedNodeId]);

  const effectiveMode = canToggleScope ? graphMode : "full";

  return (
    <section
      aria-label="Lineage graph"
      className="relative flex min-h-[380px] flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      {/* Top Floating Controls */}
      <div className="pointer-events-none absolute top-3.5 right-3.5 left-3.5 z-10 flex flex-wrap items-center justify-between gap-2.5">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {canToggleScope ? (
            <div
              role="group"
              aria-label="Graph scope"
              className="inline-flex items-center rounded-md border p-1 select-none"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                boxShadow: "var(--shadow-float)",
              }}
            >
              <button
                type="button"
                aria-pressed={effectiveMode === "critical"}
                onClick={() => setGraphMode("critical")}
                className="rounded px-2.5 py-1 text-[12px] font-medium transition-colors"
                style={
                  effectiveMode === "critical"
                    ? {
                        backgroundColor: "var(--ink-primary)",
                        color: "var(--bg-surface)",
                      }
                    : { color: "var(--ink-secondary)" }
                }
              >
                Critical path (<span className="tabular-nums">{criticalCount}</span>)
              </button>
              <button
                type="button"
                aria-pressed={effectiveMode === "full"}
                onClick={() => setGraphMode("full")}
                className="rounded px-2.5 py-1 text-[12px] font-medium transition-colors"
                style={
                  effectiveMode === "full"
                    ? {
                        backgroundColor: "var(--ink-primary)",
                        color: "var(--bg-surface)",
                      }
                    : { color: "var(--ink-secondary)" }
                }
              >
                Full lineage (<span className="tabular-nums">{fullCount}</span>)
              </button>
            </div>
          ) : (
            audit && (
              <div
                className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[12px]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-secondary)",
                  boxShadow: "var(--shadow-float)",
                }}
              >
                <span className="tabular-nums font-medium" style={{ color: "var(--ink-primary)" }}>
                  {fullCount} {fullCount === 1 ? "node" : "nodes"}
                </span>
                <span>·</span>
                <span>Full lineage</span>
              </div>
            )
          )}

          {hasDatasets && (
            <button
              type="button"
              aria-pressed={showDatasets}
              onClick={() => setShowDatasets((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors"
              style={{
                backgroundColor: showDatasets ? "var(--bg-active)" : "var(--bg-surface)",
                borderColor: showDatasets ? "var(--border-strong)" : "var(--border-hairline)",
                color: showDatasets ? "var(--ink-primary)" : "var(--ink-secondary)",
                boxShadow: "var(--shadow-float)",
              }}
            >
              <Database className="h-3.5 w-3.5" />
              <span>Datasets</span>
            </button>
          )}

          {effectiveMode === "full" && canToggleScope && (
            <button
              type="button"
              aria-pressed={dimUnrelated}
              onClick={() => setDimUnrelated((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors"
              style={{
                backgroundColor: dimUnrelated ? "var(--bg-active)" : "var(--bg-surface)",
                borderColor: dimUnrelated ? "var(--border-strong)" : "var(--border-hairline)",
                color: dimUnrelated ? "var(--ink-primary)" : "var(--ink-secondary)",
                boxShadow: "var(--shadow-float)",
              }}
            >
              <span>Dim unrelated</span>
            </button>
          )}
        </div>

        {/* Layout + Zoom Controls */}
        <div
          className="pointer-events-auto inline-flex items-center gap-1 rounded-md border px-2 py-1.5"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-hairline)",
            boxShadow: "var(--shadow-float)",
          }}
        >
          <button
            type="button"
            onClick={() => setRankDir((d) => (d === "TB" ? "LR" : "TB"))}
            title="Switch graph direction"
            className="inline-flex h-6 items-center gap-1.5 rounded px-2 text-[12px] font-medium transition-colors hover:bg-[var(--bg-subtle)]"
            style={{ color: "var(--ink-secondary)" }}
          >
            {rankDir === "TB" ? (
              <ArrowDownUp className="h-3.5 w-3.5" />
            ) : (
              <ArrowLeftRight className="h-3.5 w-3.5" />
            )}
            <span>{rankDir === "TB" ? "Top-down" : "Left-right"}</span>
          </button>
          <span
            className="h-4 w-px"
            style={{ backgroundColor: "var(--border-hairline)" }}
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.82)}
            aria-label="Zoom out"
            className="inline-flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-subtle)]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.22)}
            aria-label="Zoom in"
            className="inline-flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-subtle)]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const cy = cyRef.current;
              if (!cy) return;
              cy.fit(undefined, 48);
              if (cy.zoom() > 1.15) {
                cy.zoom(1.05);
                cy.center();
              }
            }}
            aria-label="Fit graph"
            className="inline-flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-subtle)]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Cytoscape Canvas */}
      <div ref={containerRef} className="h-full w-full flex-1" />

      {/* Quiet Bottom-Left Legend */}
      <div
        aria-label="Graph legend"
        className="pointer-events-none absolute bottom-3.5 left-3.5 z-10 flex flex-wrap items-center gap-3.5 rounded-md border px-3 py-2 text-[11.5px]"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          color: "var(--ink-secondary)",
          boxShadow: "var(--shadow-float)",
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[3px] border-[1.5px]"
            style={{ borderColor: "var(--safe-fg)", backgroundColor: "var(--safe-bg)" }}
          />
          Permissive
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[3px] border-[1.5px]"
            style={{ borderColor: "var(--warn-fg)", backgroundColor: "var(--warn-bg)" }}
          />
          Custom / Dataset
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[3px] border-[1.5px]"
            style={{ borderColor: "var(--danger-fg)", backgroundColor: "var(--danger-bg)" }}
          />
          Non-commercial
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0 w-4 border-t-2 border-dashed"
            style={{ borderColor: "var(--hidden-fg)" }}
          />
          Hidden config parent
        </span>
      </div>
    </section>
  );
}
