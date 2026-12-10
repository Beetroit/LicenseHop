"""Unit tests for deterministic SPDX 3.0 AI license classification."""

from __future__ import annotations

import pytest

from licensehop.licenses import (
    COPYLEFT_LICENSES,
    CUSTOM_RESTRICTIVE_LICENSES,
    NON_COMMERCIAL_LICENSES,
    PERMISSIVE_LICENSES,
    ClassificationSource,
    LicenseTier,
    classify_license,
    normalize_license_id,
)


@pytest.mark.parametrize("license_id", sorted(PERMISSIVE_LICENSES))
def test_permissive_tier(license_id: str) -> None:
    result = classify_license(license_id)
    assert result.tier is LicenseTier.PERMISSIVE
    assert result.commercial_ok is True
    assert result.viral is False
    assert result.custom_terms is False
    assert result.source is ClassificationSource.SPDX_DETERMINISTIC
    assert result.confidence == 1.0
    assert result.needs_review is False


@pytest.mark.parametrize("license_id", sorted(CUSTOM_RESTRICTIVE_LICENSES))
def test_custom_restrictive_tier(license_id: str) -> None:
    result = classify_license(license_id)
    assert result.tier is LicenseTier.CUSTOM_RESTRICTIVE
    assert result.commercial_ok is True
    assert result.requires_attribution is True
    assert result.custom_terms is True
    assert result.viral is False
    assert result.needs_review is False


@pytest.mark.parametrize("license_id", sorted(COPYLEFT_LICENSES))
def test_copyleft_tier(license_id: str) -> None:
    result = classify_license(license_id)
    assert result.tier is LicenseTier.COPYLEFT
    assert result.commercial_ok is True
    assert result.viral is True
    assert result.requires_attribution is True
    assert result.needs_review is False


@pytest.mark.parametrize("license_id", sorted(NON_COMMERCIAL_LICENSES))
def test_non_commercial_tier(license_id: str) -> None:
    result = classify_license(license_id)
    assert result.tier is LicenseTier.NON_COMMERCIAL
    assert result.commercial_ok is False
    assert result.needs_review is False


def test_non_commercial_sharealike_is_also_viral() -> None:
    result = classify_license("cc-by-nc-sa-4.0")
    assert result.tier is LicenseTier.NON_COMMERCIAL
    assert result.commercial_ok is False
    assert result.viral is True


@pytest.mark.parametrize(
    "raw", ["other", "unknown", "", "   ", None, "proprietary-foo-1.0"]
)
def test_unknown_fails_closed(raw: str | None) -> None:
    result = classify_license(raw)
    assert result.tier is LicenseTier.UNKNOWN
    assert result.commercial_ok is False
    assert result.confidence == 0.0
    assert result.needs_review is True


@pytest.mark.parametrize(
    ("raw", "expected_norm", "expected_tier"),
    [
        ("Apache-2.0", "apache-2.0", LicenseTier.PERMISSIVE),
        ("license:apache-2.0", "apache-2.0", LicenseTier.PERMISSIVE),
        ("GPL-3.0-only", "gpl-3.0", LicenseTier.COPYLEFT),
        ("LGPL-3.0-or-later", "lgpl-3.0", LicenseTier.COPYLEFT),
        ("Apache-2.0 WITH LLVM-exception", "apache-2.0", LicenseTier.PERMISSIVE),
        ("llama-3.1", "llama3.1", LicenseTier.CUSTOM_RESTRICTIVE),
        ("CC-BY-NC-4.0", "cc-by-nc-4.0", LicenseTier.NON_COMMERCIAL),
    ],
)
def test_normalization_and_aliases(
    raw: str,
    expected_norm: str,
    expected_tier: LicenseTier,
) -> None:
    assert normalize_license_id(raw) == expected_norm
    result = classify_license(raw)
    assert result.normalized == expected_norm
    assert result.tier is expected_tier


def test_compound_or_selects_least_restrictive() -> None:
    result = classify_license("GPL-3.0-only OR MIT")
    assert result.tier is LicenseTier.PERMISSIVE
    assert result.normalized == "mit"
    assert result.commercial_ok is True
    assert result.viral is False


def test_compound_and_selects_most_restrictive() -> None:
    result = classify_license("Apache-2.0 AND CC-BY-NC-4.0")
    assert result.tier is LicenseTier.NON_COMMERCIAL
    assert result.commercial_ok is False

    copyleft_and = classify_license("MIT AND GPL-3.0-or-later")
    assert copyleft_and.tier is LicenseTier.COPYLEFT
    assert copyleft_and.commercial_ok is True
    assert copyleft_and.viral is True


def test_compound_and_with_unknown_fails_closed() -> None:
    result = classify_license("MIT AND other")
    assert result.tier is LicenseTier.UNKNOWN
    assert result.commercial_ok is False
    assert result.needs_review is True


def test_parenthesized_compound_spdx_expression() -> None:
    result = classify_license("(MIT OR GPL-3.0-only) AND CC-BY-NC-4.0")
    assert result.tier is LicenseTier.NON_COMMERCIAL
    assert result.commercial_ok is False
    assert result.viral is False


def test_public_domain_permissive_requires_no_attribution() -> None:
    for lic in ("cc0-1.0", "unlicense", "wtfpl"):
        result = classify_license(lic)
        assert result.tier is LicenseTier.PERMISSIVE
        assert result.requires_attribution is False
