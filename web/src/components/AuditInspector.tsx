import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Scale,
  Shield,
} from "lucide-react";
import {
  buildVerdict,
  downloadBarPercent,
  formatDownloads,
  humanRelLabel,
  inferLicenseTier,
  LICENSE_SCALE,
  splitArtifactId,
  tierRank,
  type SemanticTone,
} from "../lib/licenseScale";
import type { AuditGraphPayload, ConflictDetail, GraphNodeData } from "../types/graph";

interface AuditInspectorProps {
  audit: AuditGraphPayload | null;
  selectedNode: GraphNodeData | null;
  onSelectModel: (modelId: string) => void;
  onSelectNode: (node: GraphNodeData) => void;
  onHoverNode: (nodeId: string | null) => void;
}

type AccordionKey = "lineage" | "swaps" | "metadata";

const HEADER_HEIGHT = 40;

function safeHttpsUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function VerdictIcon({ tone }: { tone: SemanticTone }) {
  if (tone === "safe") return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />;
  if (tone === "hidden") return <EyeOff className="h-3.5 w-3.5 shrink-0" />;
  if (tone === "warn") return <AlertTriangle className="h-3.5 w-3.5 shrink-0" />;
  return <AlertOctagon className="h-3.5 w-3.5 shrink-0" />;
}

export function AuditInspector({
  audit,
  selectedNode,
  onSelectModel,
  onSelectNode,
  onHoverNode,
}: AuditInspectorProps) {
  // All accordions closed by default per user preference
  const [openSections, setOpenSections] = useState<Record<AccordionKey, boolean>>({
    lineage: false,
    swaps: false,
    metadata: false,
  });

  // Reset accordions to closed whenever the audited focus model changes
  useEffect(() => {
    setOpenSections({ lineage: false, swaps: false, metadata: false });
  }, [audit?.focusModel.id]);

  const node = selectedNode ?? audit?.focusModel ?? null;

  const sortedConflicts = useMemo<ConflictDetail[]>(() => {
    if (!audit) return [];
    const priority = (cat: ConflictDetail["category"]): number => {
      if (cat === "WEIGHT_LINEAGE_CONFLICT") return 0;
      if (cat === "UNDECLARED_PARENT") return 1;
      return 2;
    };
    return [...audit.conflicts].sort(
      (a, b) => priority(a.category) - priority(b.category) || a.hops - b.hops,
    );
  }, [audit]);

  const edgeMap = useMemo(() => {
    const map = new Map<string, { relType: string; undeclared: boolean; evidenceSource: string }>();
    if (!audit) return map;
    for (const e of audit.edges) {
      map.set(`${e.source}->${e.target}`, {
        relType: e.relType,
        undeclared: e.undeclared,
        evidenceSource: e.evidenceSource,
      });
      if (e.target.startsWith("dataset:")) {
        map.set(`${e.source}->${e.target.replace(/^dataset:/, "")}`, {
          relType: e.relType,
          undeclared: e.undeclared,
          evidenceSource: e.evidenceSource,
        });
      }
    }
    return map;
  }, [audit]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNodeData>();
    if (!audit) return map;
    for (const n of audit.nodes) {
      map.set(n.id, n);
      if (n.kind === "Dataset") {
        map.set(n.id.replace(/^dataset:/, ""), n);
      }
    }
    return map;
  }, [audit]);

  if (!audit || !node) {
    return (
      <aside
        aria-label="Audit details"
        className="flex w-full shrink-0 items-center justify-center border-l p-6 text-[13px] lg:w-[368px]"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          color: "var(--ink-muted)",
        }}
      >
        Select a model to view its license audit.
      </aside>
    );
  }

  const verdict = buildVerdict(audit, node);
  const { org, repo, cleanId } = splitArtifactId(node.id);
  const externalUrl = safeHttpsUrl(node.hfUrl);

  const declaredTier = inferLicenseTier(node.declaredLicense);
  const decRank = tierRank(declaredTier);
  const conRank = tierRank(node.concludedTier);
  const escalated = conRank > decRank;
  const rankDelta = conRank - decRank;

  const weightConflict = audit.conflicts.find(
    (c) => c.category === "WEIGHT_LINEAGE_CONFLICT",
  );
  const undeclaredConflict = audit.conflicts.find(
    (c) => c.category === "UNDECLARED_PARENT",
  );
  const datasetConflict = audit.conflicts.find(
    (c) => c.category === "DATASET_TRAINING_RISK",
  );

  const toggleSection = (key: AccordionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const primaryConflict = sortedConflicts[0] ?? null;
  const secondaryConflicts = sortedConflicts.slice(1);
  const metadataLabel = node.kind === "Dataset" ? "Dataset metadata" : "Model metadata";

  const accordionMeta: Array<{
    key: AccordionKey;
    label: string;
    count: number | null;
  }> = [
    { key: "lineage", label: "Lineage path", count: sortedConflicts.length },
    { key: "swaps", label: "Clean swaps", count: audit.cleanSwaps.length },
    { key: "metadata", label: metadataLabel, count: null },
  ];

  const postureCells: Array<{
    label: string;
    value: string;
    tone: SemanticTone;
    icon: typeof Scale;
  }> = [
    {
      label: "Weight license",
      value: weightConflict
        ? `Conflict · ${weightConflict.hops}h`
        : node.concludedTier === "custom_restrictive"
          ? "Custom terms"
          : node.concludedTier === "copyleft"
            ? "Copyleft"
            : node.concludedTier === "permissive"
              ? "Permissive"
              : "Unknown",
      tone: weightConflict
        ? "danger"
        : node.concludedTier === "permissive"
          ? "safe"
          : node.concludedTier === "unknown"
            ? "neutral"
            : "warn",
      icon: Scale,
    },
    {
      label: "Hidden parents",
      value: undeclaredConflict
        ? undeclaredConflict.evidenceSource || "Config match"
        : "None found",
      tone: undeclaredConflict ? "hidden" : "safe",
      icon: undeclaredConflict ? EyeOff : Eye,
    },
    {
      label: "Training data",
      value: datasetConflict
        ? splitArtifactId(datasetConflict.sourceId).repo
        : "No NC dataset",
      tone: datasetConflict ? "warn" : "safe",
      icon: Database,
    },
    {
      label: "Weight format",
      value: node.hasPickle
        ? `${node.weightFormat || "pickle"} · Risk`
        : `${(node.weightFormat || "unknown").toUpperCase()} · Safe`,
      tone: node.hasPickle ? "warn" : "safe",
      icon: Shield,
    },
  ];

  return (
    <aside
      aria-label="Model audit inspector"
      className="flex h-full w-full shrink-0 flex-col overflow-y-auto border-l lg:w-[368px]"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Ancestor Breadcrumb Bar when inspecting an upstream node */}
      {!node.isFocus && (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 text-[12px]"
          style={{
            backgroundColor: "var(--bg-subtle)",
            borderColor: "var(--border-hairline)",
            color: "var(--ink-secondary)",
          }}
        >
          <button
            type="button"
            onClick={() => onSelectNode(audit.focusModel)}
            className="inline-flex items-center gap-1 font-medium hover:underline"
            style={{ color: "var(--hidden-fg)" }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to focus model</span>
          </button>
          {node.kind === "Model" && (
            <button
              type="button"
              onClick={() => onSelectModel(node.id)}
              className="rounded border px-2 py-0.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-surface)]"
              style={{
                borderColor: "var(--border-strong)",
                color: "var(--ink-primary)",
              }}
            >
              Audit this model →
            </button>
          )}
        </div>
      )}

      {/* Level 1: 2-Second Visual Summary */}
      <div
        className="shrink-0 border-b px-4 py-3.5"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[12px] font-semibold tone-${verdict.tone}`}
          >
            <VerdictIcon tone={verdict.tone} />
            <span>{verdict.title}</span>
          </span>
          {externalUrl && (
            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open on Hugging Face"
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] font-medium transition-colors hover:bg-[var(--bg-subtle)]"
              style={{ color: "var(--ink-secondary)" }}
            >
              <span>HF</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        <h2
          className="m-0 break-words text-[15.5px] font-semibold leading-snug tracking-[-0.02em]"
          style={{ color: "var(--ink-primary)" }}
        >
          {org && (
            <span className="font-normal" style={{ color: "var(--ink-muted)" }}>
              {org} /{" "}
            </span>
          )}
          {repo}
        </h2>

        <p
          className="mt-1.5 mb-0 text-[12.5px] leading-relaxed"
          style={{ color: "var(--ink-secondary)" }}
        >
          {verdict.summary}
        </p>
      </div>

      {/* Visual #1: 5-Step License Shift Scale */}
      <div
        className="border-b px-4 py-3"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="mb-2.5 flex items-baseline justify-between gap-2">
          <h3
            className="m-0 text-[12.5px] font-semibold"
            style={{ color: "var(--ink-primary)" }}
          >
            License shift
          </h3>
          <span
            className="tabular-nums text-[11.5px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {escalated
              ? `+${rankDelta} tier${rankDelta > 1 ? "s" : ""} stricter`
              : "Matches card"}
          </span>
        </div>

        <div
          role="img"
          aria-label={`License scale from claimed ${node.declaredLicense} to actual ${node.concludedLicense}`}
          className="grid grid-cols-5 gap-1"
        >
          {LICENSE_SCALE.map((step) => {
            const isConcluded = step.rank === conRank;
            const isDeclared = step.rank === decRank;
            const inRange = escalated && step.rank > decRank && step.rank < conRank;

            let barStyle: React.CSSProperties = {
              backgroundColor: "var(--bg-subtle)",
            };
            if (isConcluded) {
              barStyle = {
                backgroundColor:
                  node.concludedTier === "non_commercial"
                    ? "var(--danger-fg)"
                    : node.concludedTier === "permissive"
                      ? "var(--safe-fg)"
                      : node.concludedTier === "unknown"
                        ? "var(--ink-secondary)"
                        : "var(--warn-fg)",
              };
            } else if (isDeclared) {
              barStyle = {
                backgroundColor: "var(--safe-bg)",
                border: "1.5px solid var(--safe-fg)",
              };
            } else if (inRange) {
              barStyle = {
                backgroundColor:
                  node.concludedTier === "non_commercial"
                    ? "var(--danger-border)"
                    : "var(--warn-border)",
              };
            }

            return (
              <div key={step.tier} className="flex flex-col gap-1">
                <div
                  className="h-2 rounded-[3px] transition-colors"
                  style={barStyle}
                  title={`${step.shortLabel} (Tier ${step.rank}/5)`}
                />
                <span
                  className="truncate text-center text-[10.5px]"
                  style={{
                    color: isConcluded || isDeclared ? "var(--ink-primary)" : "var(--ink-muted)",
                    fontWeight: isConcluded || isDeclared ? 600 : 400,
                  }}
                >
                  {step.shortLabel}
                </span>
              </div>
            );
          })}
        </div>

        <div
          className="mt-2.5 flex items-center justify-between gap-2 rounded-md px-2.5 py-2"
          style={{ backgroundColor: "var(--bg-canvas)" }}
        >
          <div className="min-w-0">
            <div
              className="text-[11px]"
              style={{ color: "var(--ink-muted)" }}
              title="SPDX Declared License on the model card"
            >
              Claimed (card)
            </div>
            <div
              className="truncate font-mono text-[12px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              {node.declaredLicense}
            </div>
          </div>
          <ArrowRight
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--ink-muted)" }}
          />
          <div className="min-w-0 text-right">
            <div
              className="text-[11px]"
              style={{ color: "var(--ink-muted)" }}
              title="SPDX Concluded License inherited from upstream lineage"
            >
              Actual (inherited)
            </div>
            <div
              className="truncate font-mono text-[12px] font-semibold"
              style={{
                color: escalated
                  ? node.concludedTier === "non_commercial"
                    ? "var(--danger-fg)"
                    : "var(--warn-fg)"
                  : "var(--safe-fg)",
              }}
            >
              {node.concludedLicense}
            </div>
          </div>
        </div>
      </div>

      {/* Visual #2: 4-Signal Posture Strip (Focus Model) */}
      {node.isFocus && (
        <div
          aria-label="Compliance signals"
          className="grid grid-cols-2 border-b"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          {postureCells.map((cell, idx) => {
            const Icon = cell.icon;
            return (
              <div
                key={cell.label}
                className="flex items-start gap-2.5 px-4 py-2.5"
                style={{
                  borderRight:
                    idx % 2 === 0 ? "1px solid var(--border-hairline)" : undefined,
                  borderBottom:
                    idx < 2 ? "1px solid var(--border-hairline)" : undefined,
                }}
              >
                <span
                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border tone-${cell.tone}`}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    {cell.label}
                  </div>
                  <div
                    className="truncate text-[12.5px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                    title={cell.value}
                  >
                    {cell.value}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Level 2: Sticky Accordions — Closed by Default, Pinned at Both Top & Bottom */}
      <div className="flex shrink-0 flex-col">
        {accordionMeta.map((section, idx) => {
          const isOpen = openSections[section.key];
          const topOffset = idx * HEADER_HEIGHT;
          const bottomOffset = (accordionMeta.length - 1 - idx) * HEADER_HEIGHT;

          return (
            <div key={section.key} className="contents">
              <h3
                className="sticky z-10 m-0"
                style={{ top: `${topOffset}px`, bottom: `${bottomOffset}px` }}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleSection(section.key)}
                  className="flex h-10 w-full items-center justify-between gap-2 border-b px-4 text-left text-[13px] font-semibold transition-colors hover:bg-[var(--bg-subtle)]"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--ink-primary)",
                  }}
                >
                  <span className="flex items-center gap-2">
                    <ChevronDown
                      className="h-3.5 w-3.5 shrink-0 transition-transform duration-150"
                      style={{
                        color: "var(--ink-muted)",
                        transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
                      }}
                    />
                    <span>{section.label}</span>
                  </span>
                  {section.count !== null && (
                    <span
                      className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: isOpen ? "var(--ink-primary)" : "var(--bg-subtle)",
                        color: isOpen ? "var(--bg-surface)" : "var(--ink-secondary)",
                      }}
                    >
                      {section.count}
                    </span>
                  )}
                </button>
              </h3>

              {/* Section Body */}
              {isOpen && (
                <div
                  className="border-b px-4 py-3.5"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  {section.key === "lineage" && (
                    <div>
                      {!primaryConflict ? (
                        <p
                          className="m-0 text-[12.5px] leading-relaxed"
                          style={{ color: "var(--ink-secondary)" }}
                        >
                          No upstream license conflicts, hidden config parents, or
                          non-commercial training datasets found for this model.
                        </p>
                      ) : (
                        <>
                          <div className="mb-2.5 flex items-baseline justify-between gap-2">
                            <span
                              className="text-[12px] font-semibold"
                              style={{ color: "var(--ink-primary)" }}
                            >
                              {primaryConflict.category === "UNDECLARED_PARENT"
                                ? "Hidden parent link"
                                : primaryConflict.category === "DATASET_TRAINING_RISK"
                                  ? "Training dataset link"
                                  : "Shortest conflict path"}
                            </span>
                            <span
                              className="tabular-nums text-[11.5px]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {primaryConflict.evidenceSource
                                ? primaryConflict.evidenceSource
                                : `${primaryConflict.hops} hop${primaryConflict.hops === 1 ? "" : "s"}`}
                            </span>
                          </div>

                          {/* Interactive Vertical Stepper */}
                          <ol className="m-0 flex list-none flex-col p-0">
                            {primaryConflict.chain.map((stepId, sIdx) => {
                              const stepNode = nodeMap.get(stepId);
                              const { org: sOrg, repo: sRepo } = splitArtifactId(stepId);
                              const isFirst = sIdx === 0;
                              const isLast = sIdx === primaryConflict.chain.length - 1;
                              const prevId = sIdx > 0 ? primaryConflict.chain[sIdx - 1] : null;
                              const edgeInfo = prevId
                                ? edgeMap.get(`${prevId}->${stepId}`)
                                : undefined;
                              const nextId = !isLast ? primaryConflict.chain[sIdx + 1] : null;
                              const nextEdge = nextId
                                ? edgeMap.get(`${stepId}->${nextId}`)
                                : undefined;

                              const isHiddenStep =
                                edgeInfo?.undeclared ||
                                (isLast && primaryConflict.category === "UNDECLARED_PARENT");
                              const dotColor = isFirst
                                ? "var(--ink-primary)"
                                : isLast
                                  ? primaryConflict.category === "UNDECLARED_PARENT"
                                    ? "var(--hidden-fg)"
                                    : primaryConflict.category === "DATASET_TRAINING_RISK"
                                      ? "var(--warn-fg)"
                                      : "var(--danger-fg)"
                                  : "var(--border-strong)";

                              const licText = stepNode
                                ? stepNode.declaredLicense
                                : isLast
                                  ? primaryConflict.license
                                  : "";

                              return (
                                <li
                                  key={`${stepId}-${sIdx}`}
                                  className="flex items-stretch gap-2.5 pb-3 last:pb-0"
                                >
                                  <div
                                    className="flex w-4 shrink-0 flex-col items-center"
                                    aria-hidden="true"
                                  >
                                    <span
                                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full border-2"
                                      style={{
                                        borderColor: dotColor,
                                        backgroundColor:
                                          isFirst || isLast ? dotColor : "var(--bg-surface)",
                                      }}
                                    />
                                    {!isLast && (
                                      <span
                                        className="mt-1 w-0 flex-1"
                                        style={{
                                          minHeight: "20px",
                                          borderLeft: nextEdge?.undeclared
                                            ? "1.5px dashed var(--hidden-fg)"
                                            : "1.5px solid var(--border-strong)",
                                        }}
                                      />
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    {prevId && (
                                      <div
                                        className="mb-0.5 text-[11px]"
                                        style={{
                                          color: isHiddenStep
                                            ? "var(--hidden-fg)"
                                            : "var(--ink-muted)",
                                        }}
                                      >
                                        {isHiddenStep
                                          ? `Hidden parent (${edgeInfo?.evidenceSource || primaryConflict.evidenceSource || "config"})`
                                          : edgeInfo
                                            ? humanRelLabel(edgeInfo.relType)
                                            : "Derived from"}
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      onMouseEnter={() => onHoverNode(stepNode?.id ?? stepId)}
                                      onMouseLeave={() => onHoverNode(null)}
                                      onClick={() => {
                                        if (stepNode) onSelectNode(stepNode);
                                      }}
                                      className="-mx-1.5 -my-1 w-[calc(100%+12px)] rounded px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                                    >
                                      <div
                                        className="truncate text-[12.5px] font-medium"
                                        style={{ color: "var(--ink-primary)" }}
                                        title={stepId}
                                      >
                                        {sRepo}
                                      </div>
                                      <div
                                        className="mt-0.5 flex items-center gap-1.5 text-[11px]"
                                        style={{ color: "var(--ink-muted)" }}
                                      >
                                        <span className="truncate">
                                          {sOrg || (stepNode?.kind === "Dataset" ? "dataset" : "model")}
                                        </span>
                                        {licText && (
                                          <>
                                            <span>·</span>
                                            <span
                                              className="font-mono font-medium"
                                              style={{
                                                color: isLast
                                                  ? primaryConflict.category === "UNDECLARED_PARENT"
                                                    ? "var(--hidden-fg)"
                                                    : primaryConflict.category === "DATASET_TRAINING_RISK"
                                                      ? "var(--warn-fg)"
                                                      : "var(--danger-fg)"
                                                  : "var(--ink-secondary)",
                                              }}
                                            >
                                              {licText}
                                            </span>
                                          </>
                                        )}
                                      </div>
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ol>

                          {/* Additional Conflict Paths (Collapsed by default) */}
                          {secondaryConflicts.length > 0 && (
                            <details
                              className="mt-3 border-t pt-2"
                              style={{ borderColor: "var(--border-hairline)" }}
                            >
                              <summary
                                className="inline-flex cursor-pointer items-center gap-1.5 py-1 text-[12px] font-medium select-none hover:underline"
                                style={{ color: "var(--ink-secondary)" }}
                              >
                                <ChevronDown className="disclosure-chevron h-3.5 w-3.5" />
                                <span>
                                  +{secondaryConflicts.length} more path
                                  {secondaryConflicts.length === 1 ? "" : "s"}
                                </span>
                              </summary>
                              <div className="mt-1 flex flex-col">
                                {secondaryConflicts.map((c, idx) => (
                                  <div
                                    key={`${c.category}-${c.sourceId}-${idx}`}
                                    className="border-b py-2 text-[12px] last:border-b-0"
                                    style={{ borderColor: "var(--border-hairline)" }}
                                  >
                                    <div
                                      className="truncate font-medium"
                                      style={{ color: "var(--ink-primary)" }}
                                      title={c.sourceId}
                                    >
                                      {splitArtifactId(c.sourceId).repo}
                                    </div>
                                    <div
                                      className="mt-0.5 text-[11.5px]"
                                      style={{ color: "var(--ink-muted)" }}
                                    >
                                      <span className="font-mono">{c.license}</span> ·{" "}
                                      {c.evidenceSource
                                        ? c.evidenceSource
                                        : `${c.hops} hop${c.hops === 1 ? "" : "s"}`}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </details>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {section.key === "swaps" && (
                    <div>
                      {audit.cleanSwaps.length === 0 ? (
                        <p
                          className="m-0 text-[12.5px] leading-relaxed"
                          style={{ color: "var(--ink-secondary)" }}
                        >
                          No matching permissive replacements indexed for this family.
                        </p>
                      ) : (
                        <div className="flex flex-col">
                          {audit.cleanSwaps.map((swap) => {
                            const { org: sOrg, repo: sRepo } = splitArtifactId(swap.modelId);
                            return (
                              <button
                                key={swap.modelId}
                                type="button"
                                onClick={() => onSelectModel(swap.modelId)}
                                className="flex w-full items-center justify-between gap-3 border-b py-2.5 text-left transition-colors first:pt-0 last:border-b-0 last:pb-0 hover:opacity-85"
                                style={{ borderColor: "var(--border-hairline)" }}
                              >
                                <div className="min-w-0">
                                  <div
                                    className="truncate text-[12.5px] font-semibold"
                                    style={{ color: "var(--ink-primary)" }}
                                    title={swap.modelId}
                                  >
                                    {sRepo}
                                  </div>
                                  <div
                                    className="mt-0.5 flex items-center gap-1.5 text-[11.5px]"
                                    style={{ color: "var(--ink-muted)" }}
                                  >
                                    <span className="truncate">{sOrg}</span>
                                    <span>·</span>
                                    <span
                                      className="font-mono font-medium"
                                      style={{ color: "var(--safe-fg)" }}
                                    >
                                      {swap.concludedLicense}
                                    </span>
                                    <span>·</span>
                                    <span>{swap.weightFormat}</span>
                                  </div>
                                </div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                  <span
                                    className="tabular-nums text-[11px] font-medium"
                                    style={{ color: "var(--ink-secondary)" }}
                                  >
                                    {formatDownloads(swap.downloads)}
                                  </span>
                                  <div
                                    className="h-[3px] w-11 overflow-hidden rounded-full"
                                    style={{ backgroundColor: "var(--border-hairline)" }}
                                  >
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${downloadBarPercent(swap.downloads)}%`,
                                        backgroundColor: "var(--safe-fg)",
                                      }}
                                    />
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {section.key === "metadata" && (
                    <dl className="m-0 grid grid-cols-[106px_1fr] gap-x-2.5 gap-y-2 text-[12px]">
                      <dt style={{ color: "var(--ink-muted)" }}>
                        {node.kind === "Dataset" ? "Dataset" : "Repository"}
                      </dt>
                      <dd
                        className="m-0 break-all font-mono text-[11.5px] font-medium"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {cleanId}
                      </dd>

                      {node.kind === "Model" && (
                        <>
                          <dt style={{ color: "var(--ink-muted)" }}>Commit</dt>
                          <dd
                            className="m-0 font-mono text-[11.5px] font-medium"
                            style={{ color: "var(--ink-primary)" }}
                          >
                            {node.commitSha ? node.commitSha.slice(0, 12) : "n/a"}
                          </dd>

                          <dt style={{ color: "var(--ink-muted)" }}>30d downloads</dt>
                          <dd
                            className="tabular-nums m-0 font-medium"
                            style={{ color: "var(--ink-primary)" }}
                          >
                            {node.downloads.toLocaleString()}
                          </dd>

                          <dt style={{ color: "var(--ink-muted)" }}>Weight format</dt>
                          <dd
                            className="m-0 font-mono text-[11.5px] font-medium"
                            style={{
                              color: node.hasPickle
                                ? "var(--warn-fg)"
                                : "var(--ink-primary)",
                            }}
                          >
                            {node.weightFormat || "unknown"}
                          </dd>
                        </>
                      )}

                      <dt
                        style={{ color: "var(--ink-muted)" }}
                        title="SPDX Declared License on the model card"
                      >
                        Claimed (card)
                      </dt>
                      <dd
                        className="m-0 font-mono text-[11.5px] font-medium"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {node.declaredLicense}
                      </dd>

                      <dt
                        style={{ color: "var(--ink-muted)" }}
                        title="SPDX Concluded License inherited from upstream lineage"
                      >
                        Actual (inherited)
                      </dt>
                      <dd
                        className="m-0 font-mono text-[11.5px] font-medium"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {node.concludedLicense}
                      </dd>

                      {externalUrl && (
                        <>
                          <dt style={{ color: "var(--ink-muted)" }}>Source</dt>
                          <dd className="m-0 font-medium">
                            <a
                              href={externalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: "var(--hidden-fg)" }}
                            >
                              View on Hugging Face
                            </a>
                          </dd>
                        </>
                      )}
                    </dl>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
