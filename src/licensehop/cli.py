"""Command-line entry point for LicenseHop."""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

from licensehop import __version__
from licensehop.licenses import classify_license
from licensehop.queries import (
    DEFAULT_DB_PATH,
    ModelAudit,
    audit_model,
    clean_swap_recommendations,
    connect_readonly,
    known_model_ids,
    store_stats,
)

_SCAN_EXTENSIONS: frozenset[str] = frozenset({".py", ".yaml", ".yml", ".json", ".env"})
_SCAN_FILENAMES: frozenset[str] = frozenset({"Dockerfile", "README.md"})
_SKIP_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        ".venv",
        "venv",
        "node_modules",
        "__pycache__",
        "dist",
        "build",
        ".pytest_cache",
        ".ruff_cache",
    }
)

_EXPLICIT_MODEL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"""from_pretrained\(\s*["']([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)["']"""),
    re.compile(
        r"""\bmodel(?:_id|_name)?\s*=\s*["']([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)["']"""
    ),
    re.compile(
        r"""^\s*model(?:_id|_name)?\s*:\s*["']?([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)["']?\s*$""",
        re.MULTILINE,
    ),
)
_GENERIC_SLUG_RE = re.compile(
    r"""(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)(?![A-Za-z0-9_./-])"""
)


@dataclass(frozen=True, slots=True)
class RepoFinding:
    model_id: str
    files: list[str]
    audit: ModelAudit | None


def _is_scannable_file(path: Path) -> bool:
    return path.name in _SCAN_FILENAMES or path.suffix.lower() in _SCAN_EXTENSIONS


def scan_repository(target_path: Path, db_path: Path) -> list[RepoFinding]:
    """Scan a directory or single file for Hugging Face model IDs and audit them."""
    conn = connect_readonly(db_path)
    try:
        store_models = known_model_ids(conn)
        hits: dict[str, set[str]] = {}

        if target_path.is_file():
            candidates: list[tuple[Path, str]] = [(target_path, target_path.name)]
        else:
            candidates = []
            for file_path in sorted(target_path.rglob("*")):
                if not file_path.is_file():
                    continue
                if any(
                    part in _SKIP_DIRS
                    for part in file_path.relative_to(target_path).parts
                ):
                    continue
                if not _is_scannable_file(file_path):
                    continue
                candidates.append((file_path, str(file_path.relative_to(target_path))))

        for file_path, rel_path in candidates:
            try:
                content = file_path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue

            for pattern in _EXPLICIT_MODEL_PATTERNS:
                for match in pattern.findall(content):
                    hits.setdefault(match, set()).add(rel_path)

            for slug in _GENERIC_SLUG_RE.findall(content):
                if slug in store_models:
                    hits.setdefault(slug, set()).add(rel_path)

        findings: list[RepoFinding] = []
        for model_id in sorted(hits):
            model_audit = (
                audit_model(conn, model_id) if model_id in store_models else None
            )
            findings.append(
                RepoFinding(
                    model_id=model_id,
                    files=sorted(hits[model_id]),
                    audit=model_audit,
                )
            )
        return findings
    finally:
        conn.close()


def _cmd_stats(db_path: Path) -> int:
    conn = connect_readonly(db_path)
    try:
        s = store_stats(conn)
    finally:
        conn.close()

    print(f"LicenseHop Store Stats ({db_path})")
    print("-" * 52)
    print(f"  Models:                    {s.models:,}")
    print(f"  Datasets:                  {s.datasets:,}")
    print(f"  Licenses:                  {s.licenses:,}")
    print(f"  Organizations:             {s.organizations:,}")
    print(f"  Papers:                    {s.papers:,}")
    print(f"  Weight lineage edges:      {s.lineage_edges:,}")
    print(f"  Dataset TRAINED_ON edges:  {s.trained_on_edges:,}")
    print(f"  Divergent models:          {s.divergent_models:,}")
    print(f"    - Weight conflicts:      {s.weight_conflict_models:,}")
    print(f"    - Dataset risks:         {s.dataset_risk_models:,}")
    print(f"  Undeclared parent models:  {s.undeclared_parent_models:,}")
    print(f"  Pickle-weight models:      {s.pickle_models:,}")
    print(f"  Ontology stored:           {'yes' if s.has_ontology else 'no'}")
    return 0


def _cmd_audit(model_id: str, db_path: Path, as_json: bool) -> int:
    conn = connect_readonly(db_path)
    try:
        result = audit_model(conn, model_id)
    finally:
        conn.close()

    if result is None:
        print(f"Model not found in store: {model_id}", file=sys.stderr)
        return 1

    if as_json:
        print(json.dumps(result.to_dict(), indent=2))
        return 0

    print(f"LicenseHop Audit: {result.model_id}")
    print("-" * 72)
    print(f"  HF URL:              {result.hf_url}")
    print(f"  Commit SHA:          {result.commit_sha or 'n/a'}")
    print(f"  Downloads:           {result.downloads:,}")
    print(f"  Declared License:    {result.declared_license}")
    print(
        f"  Concluded License:   {result.concluded_license} ({result.concluded_tier})"
    )
    print(f"  License Divergence:  {'YES' if result.has_divergence else 'no'}")
    print(f"  Undeclared Parent:   {'YES' if result.has_undeclared_parent else 'no'}")
    print(f"  Pickle Weights:      {'YES' if result.has_pickle else 'no'}")

    if result.weight_lineage_conflicts:
        print(f"\n  WEIGHT_LINEAGE_CONFLICT ({len(result.weight_lineage_conflicts)}):")
        for c in result.weight_lineage_conflicts:
            chain_str = " -> ".join(c.chain)
            print(
                f"    - [{c.ancestor_tier}] {c.ancestor_license} via {c.ancestor_id} ({c.hops} hop(s))"
            )
            print(f"      Chain: {chain_str}")

    if result.dataset_training_risks:
        print(f"\n  DATASET_TRAINING_RISK ({len(result.dataset_training_risks)}):")
        for d in result.dataset_training_risks:
            chain_str = " -> ".join(d.chain)
            print(
                f"    - [{d.dataset_tier}] {d.dataset_license} via {d.dataset_id} ({d.hops} hop(s))"
            )
            print(f"      Chain: {chain_str}")

    if result.undeclared_parents:
        print(f"\n  UNDECLARED_PARENT ({len(result.undeclared_parents)}):")
        for u in result.undeclared_parents:
            print(
                f"    - {u.relationship_type} -> {u.parent_id} "
                f"(license={u.parent_license}, source={u.evidence_source})"
            )

    if not (
        result.weight_lineage_conflicts
        or result.dataset_training_risks
        or result.undeclared_parents
    ):
        print(
            "\n  Status: CLEAN (no upstream weight conflicts, dataset risks, or undeclared parents)"
        )

    return 0


def _cmd_clean_swap(query_text: str, limit: int, db_path: Path) -> int:
    conn = connect_readonly(db_path)
    try:
        recs = clean_swap_recommendations(conn, query_text, limit=limit)
    finally:
        conn.close()

    print(f'Clean-Swap Permissive Recommendations for: "{query_text}"')
    print("-" * 88)
    if not recs:
        print("  No matching clean permissive models found.")
        return 0

    print(f"{'#':<3} {'Model':<52} {'License':<12} {'Downloads':>10} {'Score':>8}")
    print("-" * 88)
    for idx, rec in enumerate(recs, start=1):
        print(
            f"{idx:<3} {rec.model_id:<52} {rec.concluded_license:<12} {rec.downloads:>10,} {rec.score:>8.4f}"
        )
    return 0


def _cmd_scan_repo(target_path: Path, db_path: Path, fail_on_divergence: bool) -> int:
    if not target_path.exists():
        print(f"Path not found: {target_path}", file=sys.stderr)
        return 2

    findings = scan_repository(target_path, db_path)
    if not findings:
        print(f"No Hugging Face model references found in {target_path}")
        return 0

    print(f"LicenseHop Repository Scan: {target_path}")
    print("-" * 106)
    print(f"{'Model':<46} {'Declared':<12} {'Concluded':<16} {'Risks':<24} {'Files'}")
    print("-" * 106)

    has_blocking_risk = False
    for finding in findings:
        files_str = ", ".join(finding.files[:3])
        if finding.audit is None:
            print(
                f"{finding.model_id:<46} {'?':<12} {'?':<16} {'NOT_IN_STORE':<24} {files_str}"
            )
            continue

        risks: list[str] = []
        if finding.audit.weight_lineage_conflicts:
            risks.append(f"WEIGHT({len(finding.audit.weight_lineage_conflicts)})")
            has_blocking_risk = True
        if finding.audit.dataset_training_risks:
            risks.append(f"DATASET({len(finding.audit.dataset_training_risks)})")
            has_blocking_risk = True
        if finding.audit.undeclared_parents:
            risks.append(f"UNDECLARED({len(finding.audit.undeclared_parents)})")
        if finding.audit.has_pickle:
            risks.append("PICKLE")

        risk_label = ",".join(risks) if risks else "CLEAN"
        print(
            f"{finding.model_id:<46} "
            f"{finding.audit.declared_license:<12} "
            f"{finding.audit.concluded_license:<16} "
            f"{risk_label:<24} "
            f"{files_str}"
        )

    if fail_on_divergence and has_blocking_risk:
        print(
            "\nFAILED: Detected WEIGHT_LINEAGE_CONFLICT or DATASET_TRAINING_RISK (--fail-on-divergence)."
        )
        return 1

    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="licensehop",
        description="LicenseHop: AI model lineage and SPDX 3.0 license compliance toolkit.",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"licensehop {__version__}",
    )
    subparsers = parser.add_subparsers(dest="command")

    classify_cmd = subparsers.add_parser(
        "classify-license",
        help="Classify a license identifier or SPDX expression.",
    )
    classify_cmd.add_argument(
        "license_id", help="Raw license identifier or SPDX expression."
    )

    stats_cmd = subparsers.add_parser("stats", help="Show Relate store statistics.")
    stats_cmd.add_argument(
        "--db", default=str(DEFAULT_DB_PATH), help="Path to Relate .rl store."
    )

    audit_cmd = subparsers.add_parser(
        "audit", help="Run full DNA compliance audit for a model."
    )
    audit_cmd.add_argument("model_id", help="Hugging Face model ID (e.g. org/model).")
    audit_cmd.add_argument(
        "--db", default=str(DEFAULT_DB_PATH), help="Path to Relate .rl store."
    )
    audit_cmd.add_argument(
        "--json", action="store_true", dest="as_json", help="Emit JSON output."
    )

    swap_cmd = subparsers.add_parser(
        "clean-swap",
        help="Recommend clean permissive replacement models via Relate Hybrid+Graph search.",
    )
    swap_cmd.add_argument(
        "query", help="Natural-language description of desired model."
    )
    swap_cmd.add_argument(
        "--limit", type=int, default=5, help="Maximum recommendations to return."
    )
    swap_cmd.add_argument(
        "--db", default=str(DEFAULT_DB_PATH), help="Path to Relate .rl store."
    )

    scan_cmd = subparsers.add_parser(
        "scan-repo",
        help="Scan a codebase for Hugging Face model IDs and audit them.",
    )
    scan_cmd.add_argument("dir_path", help="Directory or file path to scan.")
    scan_cmd.add_argument(
        "--db", default=str(DEFAULT_DB_PATH), help="Path to Relate .rl store."
    )
    scan_cmd.add_argument(
        "--fail-on-divergence",
        action="store_true",
        help="Exit non-zero if any model has a weight lineage conflict or dataset training risk.",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "classify-license":
        result = classify_license(args.license_id)
        print(json.dumps(result.to_dict(), indent=2))
        return 0
    if args.command == "stats":
        return _cmd_stats(Path(args.db))
    if args.command == "audit":
        return _cmd_audit(args.model_id, Path(args.db), bool(args.as_json))
    if args.command == "clean-swap":
        return _cmd_clean_swap(args.query, int(args.limit), Path(args.db))
    if args.command == "scan-repo":
        return _cmd_scan_repo(
            Path(args.dir_path), Path(args.db), bool(args.fail_on_divergence)
        )

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
