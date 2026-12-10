"""Store, retrieve, and compact the LicenseHop Relate Ontology Graph Spec."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

os.environ.setdefault("RELATE_PREVIEW", "ontology,hybrid-search")

import relate

DEFAULT_DB_PATH = Path("data/hf-ecosystem.rl")
DEFAULT_ONTOLOGY_PATH = Path("data/ontology.yaml")


def _ensure_preview_env() -> None:
    existing = os.environ.get("RELATE_PREVIEW", "")
    tokens = [t.strip() for t in existing.split(",") if t.strip()]
    for required in ("ontology", "hybrid-search"):
        if required not in tokens:
            tokens.append(required)
    os.environ["RELATE_PREVIEW"] = ",".join(tokens)


def store_ontology(
    db_path: str | Path = DEFAULT_DB_PATH,
    ontology_path: str | Path = DEFAULT_ONTOLOGY_PATH,
    *,
    compact: bool = True,
) -> str:
    """Write `ontology.yaml` into the Relate store, verify it, and optionally compact."""
    _ensure_preview_env()
    db_file = Path(db_path)
    yaml_file = Path(ontology_path)
    yaml_text = yaml_file.read_text(encoding="utf-8")

    conn = relate.connect(str(db_file), read_only=False)
    try:
        conn.execute("CALL db.ontology.set($yaml)", {"yaml": yaml_text}).consume()
        row = conn.execute("CALL db.ontology.get('yaml')").single()
        stored_yaml = str(row["ontology"])
        if not stored_yaml or "licensehop-spdx3-aibom" not in stored_yaml:
            raise RuntimeError(
                "Ontology verification failed: unexpected payload returned by db.ontology.get('yaml')."
            )
    finally:
        conn.close()

    if compact:
        compact_store(db_file)

    return stored_yaml


def read_ontology(db_path: str | Path = DEFAULT_DB_PATH) -> str | None:
    """Read the stored ontology YAML from a Relate store in read-only mode."""
    _ensure_preview_env()
    conn = relate.connect(str(db_path), read_only=True)
    try:
        row = conn.execute("CALL db.ontology.get('yaml')").single()
        value = row["ontology"]
        return None if value is None else str(value)
    finally:
        conn.close()


def compact_store(db_path: str | Path = DEFAULT_DB_PATH) -> None:
    """Compact a `.rl` bundle in-place via `relate clone` + atomic replace."""
    db_file = Path(db_path)
    relate_bin = shutil.which("relate")
    if relate_bin is None:
        raise FileNotFoundError(
            "`relate` CLI binary not found in PATH; cannot compact store."
        )

    tmp_file = db_file.with_name(f"{db_file.stem}.compact.rl")
    if tmp_file.exists():
        tmp_file.unlink()

    env = dict(os.environ)
    env["RELATE_PREVIEW"] = "ontology,hybrid-search"
    try:
        subprocess.run(
            [relate_bin, "clone", str(db_file), str(tmp_file)],
            check=True,
            capture_output=True,
            text=True,
            env=env,
        )
        tmp_file.replace(db_file)
    except Exception:
        if tmp_file.exists():
            tmp_file.unlink()
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Store and verify the LicenseHop Relate ontology."
    )
    parser.add_argument(
        "--db", default=str(DEFAULT_DB_PATH), help="Path to Relate .rl store."
    )
    parser.add_argument(
        "--ontology",
        default=str(DEFAULT_ONTOLOGY_PATH),
        help="Path to ontology YAML file.",
    )
    parser.add_argument(
        "--no-compact", action="store_true", help="Skip `relate clone` compaction."
    )
    args = parser.parse_args(argv)

    stored = store_ontology(args.db, args.ontology, compact=not args.no_compact)
    verified = read_ontology(args.db)
    if not verified or "licensehop-spdx3-aibom" not in verified:
        print(
            "ERROR: Failed to verify stored ontology after compaction.", file=sys.stderr
        )
        return 1

    size_mb = Path(args.db).stat().st_size / (1024 * 1024)
    print(
        f"Stored and verified ontology ({len(stored)} chars) in {args.db} ({size_mb:.2f} MB)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
