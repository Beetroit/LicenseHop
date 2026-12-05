import {
  SIGNAL_LEGEND,
  type SemanticTone,
  type SignalLegendTone,
} from "../lib/licenseScale";

const TONE_SWATCH: Record<SignalLegendTone, { fg: string; bg: string }> = {
  safe: { fg: "var(--safe-fg)", bg: "var(--safe-bg)" },
  warn: { fg: "var(--warn-fg)", bg: "var(--warn-bg)" },
  danger: { fg: "var(--danger-fg)", bg: "var(--danger-bg)" },
  hidden: { fg: "var(--hidden-fg)", bg: "var(--hidden-bg)" },
};

const TONE_SUMMARY: Record<SemanticTone, string> = {
  safe: "Permissive",
  warn: "Custom / Dataset / Pickle risk",
  danger: "Non-commercial",
  hidden: "Hidden parent",
  neutral: "Unknown",
};

export interface LicenseDeltaBadgeProps {
  declaredLicense: string;
  concludedLicense: string;
  tone: SemanticTone;
  /** Optional single-pill override (e.g. config evidence file or chokepoint badge). */
  labelOverride?: string;
  titleOverride?: string;
  align?: "left" | "right";
}

/**
 * Renders either a single status pill (when card matches inherited license) or an
 * explicit Claimed vs Actual pair so users immediately see license divergence.
 */
export function LicenseDeltaBadge({
  declaredLicense,
  concludedLicense,
  tone,
  labelOverride,
  titleOverride,
  align = "left",
}: LicenseDeltaBadgeProps) {
  if (labelOverride || declaredLicense === concludedLicense) {
    const label = labelOverride ?? concludedLicense;
    const defaultTitle = labelOverride
      ? `${labelOverride} (${TONE_SUMMARY[tone]})`
      : tone === "safe"
        ? `Verified ${concludedLicense}: card license matches traced ancestors`
        : `${concludedLicense} (${TONE_SUMMARY[tone]})`;

    return (
      <span
        className={`inline-flex max-w-full items-center truncate rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium tone-${tone}`}
        title={titleOverride ?? defaultTitle}
      >
        {label}
      </span>
    );
  }

  return (
    <div
      className={`flex flex-wrap items-center gap-1 ${
        align === "right" ? "justify-end" : ""
      }`}
      title={
        titleOverride ??
        `Card claims ${declaredLicense}, but actually inherits ${concludedLicense}`
      }
    >
      <span
        className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px]"
        style={{
          backgroundColor: "var(--bg-subtle)",
          borderColor: "var(--border-hairline)",
          color: "var(--ink-muted)",
        }}
      >
        <span className="font-sans text-[10px]">Claimed</span>
        <span>{declaredLicense}</span>
      </span>
      <span
        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium tone-${tone}`}
      >
        <span className="font-sans text-[10px] font-normal opacity-80">Actual</span>
        <span>{concludedLicense}</span>
      </span>
    </div>
  );
}

export interface SignalLegendStripProps {
  variant: "sidebar" | "popover" | "canvas";
}

/**
 * Shared semantic color legend rendered from SIGNAL_LEGEND across the sidebar,
 * search popover, and graph canvas so colors always have one consistent meaning.
 */
export function SignalLegendStrip({ variant }: SignalLegendStripProps) {
  if (variant === "canvas") {
    return (
      <div
        aria-label="Graph legend"
        className="pointer-events-none absolute bottom-3.5 left-3.5 z-10 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-md border px-3 py-2 text-[11.5px]"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          color: "var(--ink-secondary)",
          boxShadow: "var(--shadow-float)",
        }}
      >
        {SIGNAL_LEGEND.map((item) => {
          const swatch = TONE_SWATCH[item.tone];
          return (
            <span
              key={item.tone}
              className="inline-flex items-center gap-1.5"
              title={item.description}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px] border-[1.5px]"
                style={{ borderColor: swatch.fg, backgroundColor: swatch.bg }}
              />
              {item.label}
            </span>
          );
        })}
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0 w-4 border-t-2 border-dashed"
            style={{ borderColor: "var(--hidden-fg)" }}
          />
          Config edge
        </span>
      </div>
    );
  }

  const containerClass =
    variant === "sidebar"
      ? "grid grid-cols-2 gap-x-2.5 gap-y-1 border-b px-3.5 py-2 text-[10.5px]"
      : "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-[10.5px]";

  return (
    <div
      aria-label="Color key"
      className={containerClass}
      style={{
        backgroundColor: "var(--bg-canvas)",
        borderColor: "var(--border-hairline)",
        color: "var(--ink-secondary)",
      }}
    >
      {SIGNAL_LEGEND.map((item) => {
        const swatch = TONE_SWATCH[item.tone];
        return (
          <span
            key={item.tone}
            className="inline-flex min-w-0 items-center gap-1.5"
            title={item.description}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full border"
              style={{ borderColor: swatch.fg, backgroundColor: swatch.bg }}
            />
            <span className="truncate">{item.shortLabel}</span>
          </span>
        );
      })}
    </div>
  );
}
