"""Integration tests against the committed read-only Relate store data/hf-ecosystem.rl."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
import relate

from licensehop.cli import main as cli_main
from licensehop.ontology import read_ontology
from licensehop.queries import (
    DEFAULT_DB_PATH,
    audit_model,
    chokepoint_ancestors,
    clean_swap_recommendations,
    connect_readonly,
    flat_vector_search,
    store_stats,
    top_dataset_risks,
    top_undeclared_parents,
    top_weight_conflicts,
)


@pytest.fixture(scope="module")
def conn() -> Iterator[relate.Connection]:
    connection = connect_readonly(DEFAULT_DB_PATH)
    try:
        yield connection
    finally:
        connection.close()


def test_store_opens_readonly_and_has_expected_counts(conn: relate.Connection) -> None:
    stats = store_stats(conn)
    assert stats.models == 3500
    assert stats.datasets == 792
    assert stats.lineage_edges == 3809
    assert stats.divergent_models > 0
    assert stats.undeclared_parent_models > 0
    assert stats.has_ontology is True


def test_ontology_is_stored_and_readable() -> None:
    yaml_text = read_ontology(DEFAULT_DB_PATH)
    assert yaml_text is not None
    assert "licensehop-spdx3-aibom" in yaml_text
    for node_label in ("Model", "Dataset", "License", "Organization", "Paper"):
        assert node_label in yaml_text
    for rel_type in (
        "FINE_TUNED_FROM",
        "MERGED_FROM",
        "QUANTIZED_FROM",
        "ADAPTER_OF",
        "TRAINED_ON",
        "DECLARES_LICENSE",
        "PUBLISHED",
        "CITES_PAPER",
    ):
        assert rel_type in yaml_text


def test_audit_model_separates_risk_categories(conn: relate.Connection) -> None:
    weight_audit = audit_model(conn, "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF")
    assert weight_audit is not None
    assert weight_audit.declared_license == "apache-2.0"
    assert weight_audit.has_divergence is True
    assert len(weight_audit.weight_lineage_conflicts) >= 1
    assert weight_audit.weight_lineage_conflicts[0].ancestor_tier == "non_commercial"
    assert weight_audit.weight_lineage_conflicts[0].hops == 4

    dataset_audit = audit_model(conn, "OpenGVLab/InternVL2-1B")
    assert dataset_audit is not None
    assert dataset_audit.declared_license == "mit"
    assert len(dataset_audit.dataset_training_risks) >= 1
    assert dataset_audit.dataset_training_risks[0].dataset_id == "wanng/wukong100m"

    undeclared_audit = audit_model(conn, "mshojaei77/gemma-3-4b-persian-v0")
    assert undeclared_audit is not None
    assert undeclared_audit.has_undeclared_parent is True
    assert len(undeclared_audit.undeclared_parents) >= 1
    assert (
        undeclared_audit.undeclared_parents[0].evidence_source == "adapter_config.json"
    )

    assert audit_model(conn, "nonexistent/model-does-not-exist") is None


def test_top_weight_conflicts(conn: relate.Connection) -> None:
    rows = top_weight_conflicts(conn, limit=10)
    assert len(rows) == 10
    assert all(r.category == "WEIGHT_LINEAGE_CONFLICT" for r in rows)
    assert all(
        r.ancestor_tier in {"non_commercial", "copyleft", "custom_restrictive"}
        for r in rows
    )
    assert any(
        r.model_id == "Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF"
        for r in rows
    )


def test_top_dataset_risks(conn: relate.Connection) -> None:
    rows = top_dataset_risks(conn, limit=10)
    assert len(rows) == 10
    assert all(r.category == "DATASET_TRAINING_RISK" for r in rows)
    assert all(r.dataset_tier in {"non_commercial", "copyleft"} for r in rows)
    assert rows[0].downloads >= rows[-1].downloads


def test_top_undeclared_parents(conn: relate.Connection) -> None:
    rows = top_undeclared_parents(conn, limit=10)
    assert len(rows) == 10
    assert all(r.category == "UNDECLARED_PARENT" for r in rows)
    assert all(
        r.evidence_source in {"mergekit_config.yml", "adapter_config.json"}
        for r in rows
    )


def test_chokepoint_ancestors(conn: relate.Connection) -> None:
    rows = chokepoint_ancestors(conn, limit=10)
    assert len(rows) == 10
    assert rows[0].blast_radius >= rows[-1].blast_radius > 0
    assert all(r.ancestor_type in {"Model", "Dataset"} for r in rows)


def test_clean_swap_returns_zero_divergent_models(conn: relate.Connection) -> None:
    query = "abliterated 27B GGUF model"
    clean = clean_swap_recommendations(conn, query, limit=5)
    assert len(clean) == 5
    for rec in clean:
        assert rec.has_divergence is False
        assert rec.concluded_tier == "permissive"
        assert rec.has_pickle is False

    flat = flat_vector_search(conn, query, limit=5)
    assert len(flat) == 5


def test_cli_scan_repo_detects_tainted_model_and_exits_nonzero(tmp_path: Path) -> None:
    sample_py = tmp_path / "inference.py"
    sample_py.write_text(
        "from transformers import AutoModelForCausalLM\n"
        'model = AutoModelForCausalLM.from_pretrained("Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF")\n',
        encoding="utf-8",
    )

    rc = cli_main(
        [
            "scan-repo",
            str(tmp_path),
            "--db",
            str(DEFAULT_DB_PATH),
            "--fail-on-divergence",
        ]
    )
    assert rc == 1

    clean_dir = tmp_path / "empty_sub"
    clean_dir.mkdir()
    assert (
        cli_main(
            [
                "scan-repo",
                str(clean_dir),
                "--db",
                str(DEFAULT_DB_PATH),
                "--fail-on-divergence",
            ]
        )
        == 0
    )


def test_cli_scan_repo_supports_single_file_examples() -> None:
    clean_rc = cli_main(
        [
            "scan-repo",
            "examples/clean_app.py",
            "--db",
            str(DEFAULT_DB_PATH),
            "--fail-on-divergence",
        ]
    )
    assert clean_rc == 0

    tainted_rc = cli_main(
        [
            "scan-repo",
            "examples/tainted_app.py",
            "--db",
            str(DEFAULT_DB_PATH),
            "--fail-on-divergence",
        ]
    )
    assert tainted_rc == 1
