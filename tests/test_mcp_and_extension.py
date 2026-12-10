"""Live read-only Relate MCP stdio guardrail & Relate extension validation tests."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import cast

import pytest

STORE_PATH = Path("data/hf-ecosystem.rl")
EXTENSION_DIR = Path("extensions/licensehop")


class _McpStdioSession:
    """Minimal newline-delimited JSON-RPC 2.0 client for `relate serve --mcp stdio`."""

    def __init__(self, proc: subprocess.Popen[str]) -> None:
        self._proc = proc
        self._next_id = 0

    def send(self, payload: dict[str, object]) -> None:
        assert self._proc.stdin is not None
        self._proc.stdin.write(json.dumps(payload, separators=(",", ":")) + "\n")
        self._proc.stdin.flush()

    def request(self, method: str, params: dict[str, object]) -> dict[str, object]:
        self._next_id += 1
        req_id = self._next_id
        self.send({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
        assert self._proc.stdout is not None
        while True:
            line = self._proc.stdout.readline()
            if not line:
                stderr_out = self._proc.stderr.read() if self._proc.stderr else ""
                raise AssertionError(
                    f"MCP server closed stdout before answering {method}. stderr={stderr_out!r}"
                )
            msg = cast(dict[str, object], json.loads(line))
            if msg.get("id") == req_id:
                return msg


def _extract_tool_text(response: dict[str, object]) -> str:
    result = cast(dict[str, object], response.get("result") or {})
    content = cast(list[dict[str, object]], result.get("content") or [])
    texts = [
        str(block.get("text", "")) for block in content if block.get("type") == "text"
    ]
    return "\n".join(texts)


def test_mcp_readonly_guardrail_live() -> None:
    relate_bin = shutil.which("relate")
    if relate_bin is None:
        pytest.skip("`relate` CLI binary not installed on PATH")

    env = dict(os.environ)
    env["RELATE_PREVIEW"] = "ontology,hybrid-search"

    proc = subprocess.Popen(
        [
            relate_bin,
            "serve",
            "--mcp",
            "stdio",
            "--database",
            str(STORE_PATH),
            "--read-only",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    session = _McpStdioSession(proc)
    try:
        # 1. MCP initialize handshake
        init_resp = session.request(
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "licensehop-pytest", "version": "0.1.0"},
            },
        )
        assert "error" not in init_resp, f"initialize failed: {init_resp}"
        init_result = cast(dict[str, object], init_resp["result"])
        assert "protocolVersion" in init_result
        session.send({"jsonrpc": "2.0", "method": "notifications/initialized"})

        # 2. tools/list — write_cypher must NOT be exposed in --read-only mode
        tools_resp = session.request("tools/list", {})
        assert "error" not in tools_resp, f"tools/list failed: {tools_resp}"
        tools_result = cast(dict[str, object], tools_resp["result"])
        tools = cast(list[dict[str, object]], tools_result.get("tools") or [])
        tool_names = {str(t["name"]) for t in tools}
        assert "get_schema" in tool_names
        assert "read_cypher" in tool_names
        assert "write_cypher" not in tool_names

        # 3. tools/call get_schema
        schema_resp = session.request(
            "tools/call", {"name": "get_schema", "arguments": {}}
        )
        assert "error" not in schema_resp
        schema_text = _extract_tool_text(schema_resp)
        assert "Model" in schema_text
        assert "Dataset" in schema_text
        assert "License" in schema_text

        # 4. tools/call read_cypher — verify real divergence rows for 4-hop model
        audit_resp = session.request(
            "tools/call",
            {
                "name": "read_cypher",
                "arguments": {
                    "statement": (
                        "MATCH (m:Model {id: $model_id}) "
                        "MATCH p = SHORTEST 1 (m)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF*1..8]->(anc:Model) "
                        "MATCH (anc)-[:DECLARES_LICENSE]->(l:License) "
                        "WHERE l.tier = 'non_commercial' "
                        "RETURN m.id AS model_id, m.declared_license AS declared_license, "
                        "m.concluded_license AS concluded_license, m.has_divergence AS has_divergence, "
                        "anc.id AS ancestor_id, l.spdx_id AS ancestor_license, length(p) AS hops "
                        "ORDER BY hops ASC LIMIT 1"
                    ),
                    "parameters": {
                        "model_id": "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF"
                    },
                },
            },
        )
        assert "error" not in audit_resp
        audit_text = _extract_tool_text(audit_resp)
        assert "mradermacher/MN-12B-Runeweaver-RP-RU-i1-GGUF" in audit_text
        assert "apache-2.0" in audit_text
        assert "cc-by-nc-4.0" in audit_text

        # 5. tools/call read_cypher — write attempt MUST be refused by read-only guard
        hack_resp = session.request(
            "tools/call",
            {
                "name": "read_cypher",
                "arguments": {"statement": "CREATE (:Hack {id: 'blocked'})"},
            },
        )
        hack_result = cast(dict[str, object], hack_resp.get("result") or {})
        hack_text = _extract_tool_text(hack_resp).lower()
        refused = (
            "error" in hack_resp
            or bool(hack_result.get("isError"))
            or "read-only" in hack_text
            or "read only" in hack_text
            or "refused" in hack_text
            or "write" in hack_text
        )
        assert refused, (
            f"Expected read-only guard to refuse CREATE (:Hack), got: {hack_resp}"
        )
    finally:
        if proc.stdin:
            proc.stdin.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


def test_relate_extension_check_passes() -> None:
    relate_bin = shutil.which("relate")
    if relate_bin is None:
        pytest.skip("`relate` CLI binary not installed on PATH")

    proc = subprocess.run(
        [relate_bin, "extension", "check", str(EXTENSION_DIR)],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, (
        f"relate extension check failed (rc={proc.returncode}):\n"
        f"stdout={proc.stdout}\nstderr={proc.stderr}"
    )
    assert "manifest: ok" in proc.stdout
    assert "initialize: ok" in proc.stdout
