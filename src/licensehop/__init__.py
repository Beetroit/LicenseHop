"""LicenseHop: AI model lineage and SPDX 3.0 license compliance graph."""

from licensehop.licenses import (
    ClassificationSource,
    LicenseClassification,
    LicenseTier,
    classify_license,
    normalize_license_id,
)

__version__ = "0.1.0"

__all__ = [
    "ClassificationSource",
    "LicenseClassification",
    "LicenseTier",
    "__version__",
    "classify_license",
    "normalize_license_id",
]
