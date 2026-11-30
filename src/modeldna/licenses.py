"""Deterministic SPDX 3.0 AI license classification (5 tiers).

Provides an offline, deterministic fast path for classifying SPDX and Hugging Face
model license identifiers, plus typed provenance fields (`source`, `confidence`)
ready for downstream fallback classifiers (e.g. Gemini Decisions API on prose
`LICENSE.md` files).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum


class LicenseTier(str, Enum):
    """Five-tier AI license compliance taxonomy."""

    PERMISSIVE = "permissive"
    CUSTOM_RESTRICTIVE = "custom_restrictive"
    COPYLEFT = "copyleft"
    NON_COMMERCIAL = "non_commercial"
    UNKNOWN = "unknown"


class ClassificationSource(str, Enum):
    """Provenance of a license classification verdict."""

    SPDX_DETERMINISTIC = "spdx_deterministic"
    GEMINI_DECISION_1 = "gemini_decision_1"


@dataclass(frozen=True, slots=True)
class LicensePolicy:
    """Canonical compliance attributes for a single known license identifier."""

    tier: LicenseTier
    commercial_ok: bool
    requires_attribution: bool
    viral: bool
    custom_terms: bool


@dataclass(frozen=True, slots=True)
class LicenseClassification:
    """Deterministic or model-assisted classification result for a license input."""

    raw: str
    normalized: str
    tier: LicenseTier
    commercial_ok: bool
    requires_attribution: bool
    viral: bool
    custom_terms: bool
    source: ClassificationSource = ClassificationSource.SPDX_DETERMINISTIC
    confidence: float = 1.0

    @property
    def needs_review(self) -> bool:
        """True when license is unknown or low-confidence and should be escalated."""
        return self.tier is LicenseTier.UNKNOWN or self.confidence < 0.85

    def to_dict(self) -> dict[str, str | bool | float]:
        return {
            "raw": self.raw,
            "normalized": self.normalized,
            "tier": self.tier.value,
            "commercial_ok": self.commercial_ok,
            "requires_attribution": self.requires_attribution,
            "viral": self.viral,
            "custom_terms": self.custom_terms,
            "source": self.source.value,
            "confidence": self.confidence,
            "needs_review": self.needs_review,
        }


_TIER_RESTRICTIVENESS: dict[LicenseTier, int] = {
    LicenseTier.PERMISSIVE: 0,
    LicenseTier.CUSTOM_RESTRICTIVE: 1,
    LicenseTier.COPYLEFT: 2,
    LicenseTier.UNKNOWN: 3,
    LicenseTier.NON_COMMERCIAL: 4,
}

_NO_ATTRIBUTION_PERMISSIVE: frozenset[str] = frozenset(
    {"cc0-1.0", "unlicense", "wtfpl"}
)

PERMISSIVE_LICENSES: frozenset[str] = frozenset(
    {
        "mit",
        "apache-2.0",
        "bsd-3-clause",
        "bsd-2-clause",
        "isc",
        "cc0-1.0",
        "cc-by-4.0",
        "unlicense",
        "wtfpl",
        "mpl-2.0",
    }
)

CUSTOM_RESTRICTIVE_LICENSES: frozenset[str] = frozenset(
    {
        "llama2",
        "llama3",
        "llama3.1",
        "llama3.2",
        "llama3.3",
        "llama4",
        "gemma",
        "openrail",
        "openrail++",
        "creativeml-openrail-m",
        "qwen",
        "deepseek",
        "yi",
        "falcon-180b-tii",
        "nvidia-open-model-license",
    }
)

COPYLEFT_LICENSES: frozenset[str] = frozenset(
    {
        "gpl-3.0",
        "agpl-3.0",
        "lgpl-3.0",
        "cc-by-sa-4.0",
        "cc-by-sa-3.0",
        "odbl",
    }
)

NON_COMMERCIAL_LICENSES: frozenset[str] = frozenset(
    {
        "cc-by-nc-4.0",
        "cc-by-nc-3.0",
        "cc-by-nc-sa-4.0",
        "cc-by-nc-nd-4.0",
        "qwen-research",
        "mistral-research",
        "llama3-research",
    }
)

UNKNOWN_SENTINELS: frozenset[str] = frozenset({"other", "unknown", ""})

_LICENSE_ALIASES: dict[str, str] = {
    "apache2": "apache-2.0",
    "apache-2": "apache-2.0",
    "bsd-3": "bsd-3-clause",
    "bsd-2": "bsd-2-clause",
    "cc0": "cc0-1.0",
    "gplv3": "gpl-3.0",
    "agplv3": "agpl-3.0",
    "lgplv3": "lgpl-3.0",
    "odbl-1.0": "odbl",
    "llama-2": "llama2",
    "llama-3": "llama3",
    "llama-3.1": "llama3.1",
    "llama-3.2": "llama3.2",
    "llama-3.3": "llama3.3",
    "llama-4": "llama4",
    "llama-3-research": "llama3-research",
}


def _build_policy_registry() -> dict[str, LicensePolicy]:
    registry: dict[str, LicensePolicy] = {}

    for lic in PERMISSIVE_LICENSES:
        registry[lic] = LicensePolicy(
            tier=LicenseTier.PERMISSIVE,
            commercial_ok=True,
            requires_attribution=lic not in _NO_ATTRIBUTION_PERMISSIVE,
            viral=False,
            custom_terms=False,
        )

    for lic in CUSTOM_RESTRICTIVE_LICENSES:
        registry[lic] = LicensePolicy(
            tier=LicenseTier.CUSTOM_RESTRICTIVE,
            commercial_ok=True,
            requires_attribution=True,
            viral=False,
            custom_terms=True,
        )

    for lic in COPYLEFT_LICENSES:
        registry[lic] = LicensePolicy(
            tier=LicenseTier.COPYLEFT,
            commercial_ok=True,
            requires_attribution=True,
            viral=True,
            custom_terms=False,
        )

    for lic in NON_COMMERCIAL_LICENSES:
        registry[lic] = LicensePolicy(
            tier=LicenseTier.NON_COMMERCIAL,
            commercial_ok=False,
            requires_attribution=True,
            viral="sa" in lic.split("-"),
            custom_terms=lic.endswith("-research"),
        )

    return registry


LICENSE_REGISTRY: dict[str, LicensePolicy] = _build_policy_registry()

_UNKNOWN_POLICY = LicensePolicy(
    tier=LicenseTier.UNKNOWN,
    commercial_ok=False,
    requires_attribution=True,
    viral=False,
    custom_terms=False,
)

_WITH_CLAUSE_RE = re.compile(r"\s+with\s+.+$", re.IGNORECASE)


def _split_top_level(expr: str, operator: str) -> list[str]:
    """Split an SPDX expression on whitespace-bounded `operator` at paren depth 0."""
    tokens = expr.split()
    if len(tokens) < 3:
        return [expr]

    op_lower = operator.lower()
    parts: list[str] = []
    current: list[str] = []
    depth = 0

    for token in tokens:
        if depth == 0 and token.lower() == op_lower and current:
            parts.append(" ".join(current))
            current = []
            continue
        current.append(token)
        depth += token.count("(") - token.count(")")

    if current:
        parts.append(" ".join(current))

    return parts if len(parts) > 1 else [expr]


def _strip_outer_parens(expr: str) -> str:
    text = expr.strip()
    while text.startswith("(") and text.endswith(")"):
        depth = 0
        balanced_outer = True
        for idx, ch in enumerate(text):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0 and idx < len(text) - 1:
                    balanced_outer = False
                    break
        if not balanced_outer or depth != 0:
            break
        text = text[1:-1].strip()
    return text


def normalize_license_id(raw: str | None) -> str:
    """Normalize a single SPDX or Hugging Face license identifier."""
    if raw is None:
        return ""

    cleaned = _strip_outer_parens(raw).strip().lower()
    if cleaned.startswith("license:"):
        cleaned = cleaned[len("license:") :].strip()

    cleaned = _WITH_CLAUSE_RE.sub("", cleaned).strip()

    for suffix in ("-only", "-or-later"):
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)]
            break

    return _LICENSE_ALIASES.get(cleaned, cleaned)


def _classify_single(raw: str) -> LicenseClassification:
    normalized = normalize_license_id(raw)
    if normalized in UNKNOWN_SENTINELS:
        policy = _UNKNOWN_POLICY
        canonical = normalized or "unknown"
    else:
        policy = LICENSE_REGISTRY.get(normalized, _UNKNOWN_POLICY)
        canonical = normalized

    return LicenseClassification(
        raw=raw,
        normalized=canonical,
        tier=policy.tier,
        commercial_ok=policy.commercial_ok,
        requires_attribution=policy.requires_attribution,
        viral=policy.viral,
        custom_terms=policy.custom_terms,
        source=ClassificationSource.SPDX_DETERMINISTIC,
        confidence=1.0 if policy.tier is not LicenseTier.UNKNOWN else 0.0,
    )


def _combine_and(raw: str, parts: list[LicenseClassification]) -> LicenseClassification:
    strictest = max(parts, key=lambda item: _TIER_RESTRICTIVENESS[item.tier])
    normalized = " AND ".join(item.normalized for item in parts)
    return LicenseClassification(
        raw=raw,
        normalized=normalized,
        tier=strictest.tier,
        commercial_ok=all(item.commercial_ok for item in parts),
        requires_attribution=any(item.requires_attribution for item in parts),
        viral=any(item.viral for item in parts),
        custom_terms=any(item.custom_terms for item in parts),
        source=ClassificationSource.SPDX_DETERMINISTIC,
        confidence=min(item.confidence for item in parts),
    )


def classify_license(raw: str | None) -> LicenseClassification:
    """Deterministically classify a license string or compound SPDX expression.

    Supports SPDX `OR` (choose least restrictive branch) and `AND` (enforce most
    restrictive combination). Unrecognized or empty values fail closed to
    `LicenseTier.UNKNOWN` with `commercial_ok=False`.
    """
    original = "" if raw is None else raw
    expr = _strip_outer_parens(original)
    if not expr:
        return _classify_single(original)

    or_branches = _split_top_level(expr, "or")
    if len(or_branches) > 1:
        evaluated_branches = [classify_license(branch) for branch in or_branches]
        best = min(
            evaluated_branches, key=lambda item: _TIER_RESTRICTIVENESS[item.tier]
        )
        return LicenseClassification(
            raw=original,
            normalized=best.normalized,
            tier=best.tier,
            commercial_ok=best.commercial_ok,
            requires_attribution=best.requires_attribution,
            viral=best.viral,
            custom_terms=best.custom_terms,
            source=best.source,
            confidence=best.confidence,
        )

    and_parts = _split_top_level(expr, "and")
    if len(and_parts) > 1:
        evaluated_parts = [classify_license(part) for part in and_parts]
        return _combine_and(original, evaluated_parts)

    return _classify_single(original)
