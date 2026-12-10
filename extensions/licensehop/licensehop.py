#!/usr/bin/env python3
"""licensehop — a Relate extension (MCP stdio client).

Scaffolded by `relate extension init licensehop --lang py`. Traces Hugging Face
model lineage recursively (including undeclared `adapter_config.json` and
`mergekit_config.yml` parents and training dataset licenses), writes an
SPDX-3.0 AI-BOM subgraph into the Relate store, runs fixed-point Cypher license
propagation, and reports a DNA compliance audit summary.

Standard library only: zero third-party dependencies.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from typing import Any

# The MCP revision this package speaks — the manifest's `protocol` and the
# handshake's `protocolVersion`. A host that answers another revision fails
# the handshake instead of downgrading.
PROTOCOL_VERSION = "2025-06-18"
NAME = "licensehop"
VERSION = "0.1.0"


def read_envelope() -> dict[str, Any]:
    """The host's request envelope: the manifest's resolved flag values, one
    JSON line on stdin, written before the session starts."""
    line = sys.stdin.readline()
    if not line:
        raise SystemExit("mcp: the host wrote no request envelope")
    return json.loads(line)


class Client:
    """The minimal MCP client: one JSON-RPC line per message, ids echoed.

    The host is the MCP server — it alone owns the store — so every call
    below is a `tools/call` on its five-tool table. The handshake publishes
    the mount's caps and the store's capacity; both stay on the client after
    `start()` so a walk can size its work against them.
    """

    def __init__(self) -> None:
        self._next_id = 0
        self.caps: dict[str, Any] = {}
        self.capacity: dict[str, Any] = {}

    def _send(self, message: dict[str, Any]) -> None:
        sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
        sys.stdout.flush()

    def request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        self._next_id += 1
        request_id = self._next_id
        self._send(
            {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        )
        while True:
            line = sys.stdin.readline()
            if not line:
                raise SystemExit(
                    f"mcp: the host closed the session before answering {method}"
                )
            message = json.loads(line)
            if message.get("id") != request_id:
                continue  # a notification, or an answer nobody asked for
            if "error" in message:
                raise SystemExit(
                    f"mcp: {method} refused: {json.dumps(message['error'])}"
                )
            return message.get("result", {})

    def start(self) -> dict[str, Any]:
        """Read the envelope, run the initialize handshake, confirm it."""
        envelope = read_envelope()
        result = self.request(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": NAME, "version": VERSION},
            },
        )
        answered = result.get("protocolVersion")
        if answered != PROTOCOL_VERSION:
            raise SystemExit(
                f"mcp: the host speaks {answered!r}, not {PROTOCOL_VERSION!r}"
            )
        self.caps = result.get("caps", {})
        self.capacity = result.get("capacity", {})
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        return envelope

    def call(self, tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
        """One `tools/call`; returns the tool's JSON result."""
        result = self.request("tools/call", {"name": tool, "arguments": arguments})
        for block in result.get("content", []):
            if block.get("type") == "text":
                return json.loads(block["text"])
        raise SystemExit(f"mcp: '{tool}' answered no text content")


# ---------------------------------------------------------------------------
# LicenseHop stdlib-only license classifier & Hugging Face lineage crawler
# ---------------------------------------------------------------------------

HF_BASE = "https://huggingface.co"
HTTP_TIMEOUT_SECS = 15
USER_AGENT = f"LicenseHop-Relate-Extension/{VERSION}"

REPO_SLUG_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
DATASET_SLUG_RE = re.compile(r"^[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)?$")
MERGEKIT_MODEL_RE = re.compile(
    r"""^\s*-?\s*(?:model|base_model)\s*:\s*["']?([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)["']?"""
)
MERGEKIT_WEIGHT_RE = re.compile(r"""^\s*weight\s*:\s*([0-9]+(?:\.[0-9]+)?)""")

NO_ATTRIBUTION_PERMISSIVE = frozenset({"cc0-1.0", "unlicense", "wtfpl"})

PERMISSIVE_LICENSES = frozenset(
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
CUSTOM_RESTRICTIVE_LICENSES = frozenset(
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
        "bigscience-bloom-rail-1.0",
        "qwen",
        "deepseek",
        "yi",
        "falcon-180b-tii",
        "nvidia-open-model-license",
    }
)
COPYLEFT_LICENSES = frozenset(
    {
        "gpl-3.0",
        "agpl-3.0",
        "lgpl-3.0",
        "cc-by-sa-4.0",
        "cc-by-sa-3.0",
        "odbl",
    }
)
NON_COMMERCIAL_LICENSES = frozenset(
    {
        "cc-by-nc-4.0",
        "cc-by-nc-3.0",
        "cc-by-nc-2.0",
        "cc-by-nc-sa-4.0",
        "cc-by-nc-nd-4.0",
        "qwen-research",
        "mistral-research",
        "llama3-research",
        "fair-noncommercial-research-license",
    }
)
LICENSE_ALIASES = {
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


def normalize_license(raw: str | None) -> str:
    if not raw or not raw.strip():
        return "unknown"
    text = raw.strip().lower()
    if text.startswith("license:"):
        text = text[len("license:") :].strip()
    if " with " in text:
        text = text.split(" with ", 1)[0].strip()
    for suffix in ("-only", "-or-later"):
        text = text.removesuffix(suffix)
    text = LICENSE_ALIASES.get(text, text)
    return text or "unknown"


def classify_license_info(raw: str | None) -> dict[str, Any]:
    """Classify a license using LicenseHop's Relate 1..5 rank convention."""
    if not raw or not str(raw).strip():
        return {
            "spdx_id": "unknown",
            "tier": "unknown",
            "rank": 2,
            "commercial_ok": False,
            "requires_attribution": True,
        }

    text = str(raw).strip()
    # Handle simple compound OR / AND expressions
    if re.search(r"\s+OR\s+", text, flags=re.IGNORECASE):
        parts = [
            classify_license_info(p)
            for p in re.split(r"\s+OR\s+", text, flags=re.IGNORECASE)
        ]
        return min(parts, key=lambda x: int(x["rank"]))
    if re.search(r"\s+AND\s+", text, flags=re.IGNORECASE):
        parts = [
            classify_license_info(p)
            for p in re.split(r"\s+AND\s+", text, flags=re.IGNORECASE)
        ]
        return max(parts, key=lambda x: int(x["rank"]))

    norm = normalize_license(text)
    if norm in PERMISSIVE_LICENSES:
        return {
            "spdx_id": norm,
            "tier": "permissive",
            "rank": 1,
            "commercial_ok": True,
            "requires_attribution": norm not in NO_ATTRIBUTION_PERMISSIVE,
        }
    if norm in CUSTOM_RESTRICTIVE_LICENSES:
        return {
            "spdx_id": norm,
            "tier": "custom_restrictive",
            "rank": 3,
            "commercial_ok": True,
            "requires_attribution": True,
        }
    if norm in COPYLEFT_LICENSES:
        return {
            "spdx_id": norm,
            "tier": "copyleft",
            "rank": 4,
            "commercial_ok": True,
            "requires_attribution": True,
        }
    if norm in NON_COMMERCIAL_LICENSES or "noncommercial" in norm or "-nc-" in norm:
        return {
            "spdx_id": norm,
            "tier": "non_commercial",
            "rank": 5,
            "commercial_ok": False,
            "requires_attribution": True,
        }
    return {
        "spdx_id": norm if norm not in {"", "other"} else "unknown",
        "tier": "unknown",
        "rank": 2,
        "commercial_ok": False,
        "requires_attribution": True,
    }


def hf_fetch_text(url: str, token: str) -> str | None:
    if not url.startswith(HF_BASE + "/"):
        return None
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json, text/plain, */*"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SECS) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403, 404):
                return None
            if attempt == 0 and exc.code in (429, 500, 502, 503, 504):
                time.sleep(1.0)
                continue
            sys.stderr.write(f"licensehop: HTTP {exc.code} fetching {url}\n")
            return None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            if attempt == 0:
                time.sleep(1.0)
                continue
            sys.stderr.write(f"licensehop: network error fetching {url}: {exc}\n")
            return None
    return None


def hf_fetch_json(url: str, token: str) -> dict[str, Any] | None:
    raw = hf_fetch_text(url, token)
    if raw is None:
        return None
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def infer_weight_format(filenames: list[str]) -> tuple[str, bool]:
    lower = [f.lower() for f in filenames]
    if any(f.endswith(".gguf") for f in lower):
        return ("gguf", False)
    if any(f.endswith(".safetensors") for f in lower):
        return ("safetensors", False)
    if any(f.endswith((".bin", ".pt", ".pth", ".ckpt", ".pkl")) for f in lower):
        return ("pickle_only", True)
    return ("unknown", False)


def extract_license_from_meta(meta: dict[str, Any]) -> str:
    card = meta.get("cardData") or {}
    if isinstance(card, dict):
        lic = card.get("license")
        if isinstance(lic, list) and lic:
            return str(lic[0])
        if isinstance(lic, str) and lic.strip():
            return lic.strip()
    for tag in meta.get("tags") or []:
        if isinstance(tag, str) and tag.startswith("license:"):
            return tag[len("license:") :].strip()
    return "unknown"


def infer_rel_type(rel_hint: str, repo_id: str, weight_format: str) -> str:
    hint = rel_hint.lower().strip()
    if hint == "quantized" or weight_format == "gguf" or "gguf" in repo_id.lower():
        return "QUANTIZED_FROM"
    if hint == "merge":
        return "MERGED_FROM"
    if hint == "adapter":
        return "ADAPTER_OF"
    return "FINE_TUNED_FROM"


def extract_declared_parents(
    repo_id: str, meta: dict[str, Any], weight_format: str
) -> list[dict[str, Any]]:
    parents: dict[str, dict[str, Any]] = {}
    card = meta.get("cardData") or {}
    if isinstance(card, dict):
        bm = card.get("base_model")
        bm_list = bm if isinstance(bm, list) else ([bm] if isinstance(bm, str) else [])
        for raw_parent in bm_list:
            if not isinstance(raw_parent, str):
                continue
            pid = raw_parent.strip()
            if pid != repo_id and REPO_SLUG_RE.match(pid):
                parents[pid] = {
                    "child": repo_id,
                    "parent": pid,
                    "rel_type": infer_rel_type("", repo_id, weight_format),
                    "undeclared": False,
                    "evidence_source": "cardData.base_model",
                    "weight": 1.0,
                }

    for tag in meta.get("tags") or []:
        if not isinstance(tag, str) or not tag.startswith("base_model:"):
            continue
        rest = tag[len("base_model:") :].strip()
        rel_hint = ""
        if ":" in rest:
            prefix, candidate = rest.split(":", 1)
            if prefix in {"finetune", "merge", "quantized", "adapter"}:
                rel_hint = prefix
                pid = candidate.strip()
            else:
                pid = rest
        else:
            pid = rest
        if pid != repo_id and REPO_SLUG_RE.match(pid):
            rel_type = infer_rel_type(rel_hint, repo_id, weight_format)
            if pid not in parents:
                parents[pid] = {
                    "child": repo_id,
                    "parent": pid,
                    "rel_type": rel_type,
                    "undeclared": False,
                    "evidence_source": "tags.base_model",
                    "weight": 1.0,
                }
            elif rel_hint:
                parents[pid]["rel_type"] = rel_type

    return list(parents.values())


def extract_datasets(meta: dict[str, Any]) -> list[str]:
    seen: set[str] = set()
    card = meta.get("cardData") or {}
    if isinstance(card, dict):
        ds = card.get("datasets")
        ds_list = ds if isinstance(ds, list) else ([ds] if isinstance(ds, str) else [])
        for item in ds_list:
            if isinstance(item, str):
                slug = item.strip()
                if DATASET_SLUG_RE.match(slug):
                    seen.add(slug)
    for tag in meta.get("tags") or []:
        if isinstance(tag, str) and tag.startswith("dataset:"):
            slug = tag[len("dataset:") :].strip()
            if DATASET_SLUG_RE.match(slug):
                seen.add(slug)
    return sorted(seen)


def discover_config_parents(
    repo_id: str,
    filenames: list[str],
    declared_ids: set[str],
    token: str,
) -> list[dict[str, Any]]:
    discovered: list[dict[str, Any]] = []
    file_set = set(filenames)
    quoted = urllib.parse.quote(repo_id, safe="/")

    if "adapter_config.json" in file_set:
        cfg_url = f"{HF_BASE}/{quoted}/resolve/main/adapter_config.json"
        cfg = hf_fetch_json(cfg_url, token)
        if cfg:
            base = cfg.get("base_model_name_or_path")
            if isinstance(base, str):
                pid = base.strip()
                if (
                    pid != repo_id
                    and REPO_SLUG_RE.match(pid)
                    and pid not in declared_ids
                ):
                    discovered.append(
                        {
                            "child": repo_id,
                            "parent": pid,
                            "rel_type": "ADAPTER_OF",
                            "undeclared": True,
                            "evidence_source": "adapter_config.json",
                            "weight": 1.0,
                        }
                    )

    for mk_name in ("mergekit_config.yml", "mergekit_config.yaml"):
        if mk_name not in file_set:
            continue
        mk_url = f"{HF_BASE}/{quoted}/resolve/main/{mk_name}"
        text = hf_fetch_text(mk_url, token)
        if not text:
            continue
        found_in_mk: dict[str, float] = {}
        last_pid: str | None = None
        for line in text.splitlines():
            m_model = MERGEKIT_MODEL_RE.match(line)
            if m_model:
                pid = m_model.group(1).strip()
                if pid != repo_id and REPO_SLUG_RE.match(pid):
                    found_in_mk.setdefault(pid, 1.0)
                    last_pid = pid
                continue
            m_weight = MERGEKIT_WEIGHT_RE.match(line)
            if m_weight and last_pid is not None:
                try:
                    found_in_mk[last_pid] = float(m_weight.group(1))
                except ValueError:
                    pass
        for pid, weight in found_in_mk.items():
            if pid not in declared_ids:
                discovered.append(
                    {
                        "child": repo_id,
                        "parent": pid,
                        "rel_type": "MERGED_FROM",
                        "undeclared": True,
                        "evidence_source": mk_name,
                        "weight": weight,
                    }
                )

    return discovered


# ---------------------------------------------------------------------------
# Cypher write & fixed-point propagation statements
# ---------------------------------------------------------------------------

WRITE_LICENSES = """UNWIND $rows AS row
MERGE (l:License {spdx_id: row.spdx_id})
SET l.tier = row.tier,
    l.rank = row.rank,
    l.commercial_ok = row.commercial_ok,
    l.requires_attribution = row.requires_attribution
RETURN count(l) AS count"""

WRITE_ORGS = """UNWIND $rows AS row
MERGE (o:Organization {name: row.name})
SET o.hf_url = row.hf_url
RETURN count(o) AS count"""

WRITE_MODELS = """UNWIND $rows AS row
MERGE (m:Model {id: row.id})
SET m.org = row.org,
    m.declared_license = row.declared_license,
    m.concluded_license = row.concluded_license,
    m.concluded_tier = row.concluded_tier,
    m.concluded_rank = row.concluded_rank,
    m.concluded_hops = row.concluded_hops,
    m.concluded_source = row.concluded_source,
    m.concluded_source_type = row.concluded_source_type,
    m.has_divergence = row.has_divergence,
    m.has_undeclared_parent = row.has_undeclared_parent,
    m.has_pickle = row.has_pickle,
    m.gated = row.gated,
    m.downloads = row.downloads,
    m.likes = row.likes,
    m.pipeline_tag = row.pipeline_tag,
    m.weight_format = row.weight_format,
    m.commit_sha = row.commit_sha,
    m.hf_url = row.hf_url
WITH m, row
MERGE (o:Organization {name: row.org})
MERGE (o)-[:PUBLISHED]->(m)
WITH m, row
MERGE (l:License {spdx_id: row.declared_license})
MERGE (m)-[:DECLARES_LICENSE]->(l)
RETURN count(m) AS count"""

WRITE_DATASETS = """UNWIND $rows AS row
MERGE (d:Dataset {id: row.id})
SET d.declared_license = row.declared_license,
    d.hf_url = row.hf_url
WITH d, row
MERGE (l:License {spdx_id: row.declared_license})
MERGE (d)-[:DECLARES_LICENSE]->(l)
RETURN count(d) AS count"""

WRITE_TRAINED_ON = """UNWIND $rows AS row
MATCH (m:Model {id: row.model_id})
MATCH (d:Dataset {id: row.dataset_id})
MERGE (m)-[r:TRAINED_ON]->(d)
SET r.evidence_source = 'model_card'
RETURN count(r) AS count"""

WRITE_LINEAGE_TEMPLATES = {
    "FINE_TUNED_FROM": """UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:FINE_TUNED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight
RETURN count(r) AS count""",
    "MERGED_FROM": """UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:MERGED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight
RETURN count(r) AS count""",
    "QUANTIZED_FROM": """UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:QUANTIZED_FROM]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight
RETURN count(r) AS count""",
    "ADAPTER_OF": """UNWIND $rows AS row
MATCH (c:Model {id: row.child})
MATCH (p:Model {id: row.parent})
MERGE (c)-[r:ADAPTER_OF]->(p)
SET r.undeclared = row.undeclared,
    r.evidence_source = row.evidence_source,
    r.weight = row.weight
RETURN count(r) AS count""",
}

PROPAGATE_DATASETS = """MATCH (m:Model)-[:TRAINED_ON]->(d:Dataset)-[:DECLARES_LICENSE]->(dl:License)
WHERE dl.rank >= 3 AND dl.rank > m.concluded_rank
WITH m, d, dl
ORDER BY dl.rank DESC, d.id ASC
WITH m, collect({id: d.id, spdx: dl.spdx_id, tier: dl.tier, rank: dl.rank})[0] AS worst
SET m.concluded_license = worst.spdx,
    m.concluded_tier = worst.tier,
    m.concluded_rank = worst.rank,
    m.concluded_hops = 1,
    m.concluded_source = worst.id,
    m.concluded_source_type = 'Dataset'
RETURN count(m) AS updated"""

PROPAGATE_STEP = """MATCH (c:Model)-[:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(p:Model)
WHERE p.concluded_rank >= 3
  AND (
    p.concluded_rank > c.concluded_rank
    OR (p.concluded_rank = c.concluded_rank AND p.concluded_hops + 1 < c.concluded_hops)
  )
WITH c, p
ORDER BY p.concluded_rank DESC, p.concluded_hops ASC, p.id ASC
WITH c, collect(p)[0] AS best
SET c.concluded_license = best.concluded_license,
    c.concluded_tier = best.concluded_tier,
    c.concluded_rank = best.concluded_rank,
    c.concluded_hops = best.concluded_hops + 1,
    c.concluded_source = best.concluded_source,
    c.concluded_source_type = best.concluded_source_type
RETURN count(c) AS updated"""

FINALIZE_DIVERGENCE = """MATCH (m:Model)-[:DECLARES_LICENSE]->(ml:License)
SET m.has_divergence = (m.concluded_rank > ml.rank AND m.concluded_rank >= 3)
RETURN count(m) AS finalized"""

FINALIZE_UNDECLARED = """MATCH (m:Model)
OPTIONAL MATCH (m)-[r:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(:Model)
WHERE r.undeclared = true
WITH m, count(r) > 0 AS has_u
SET m.has_undeclared_parent = has_u
RETURN count(m) AS updated"""

AUDIT_TARGET = """MATCH (m:Model {id: $model_id})
RETURN m.id AS id,
       m.declared_license AS declared_license,
       m.concluded_license AS concluded_license,
       m.concluded_tier AS concluded_tier,
       m.concluded_source AS concluded_source,
       m.concluded_source_type AS concluded_source_type,
       m.concluded_hops AS concluded_hops,
       m.has_divergence AS has_divergence,
       m.has_undeclared_parent AS has_undeclared_parent,
       m.has_pickle AS has_pickle"""

AUDIT_UNDECLARED = """MATCH (m:Model {id: $model_id})-[r:FINE_TUNED_FROM|MERGED_FROM|QUANTIZED_FROM|ADAPTER_OF]->(p:Model)
WHERE r.undeclared = true
RETURN p.id AS parent_id,
       p.declared_license AS parent_license,
       type(r) AS rel_type,
       r.evidence_source AS evidence_source"""


def walk(client: Client, envelope: dict[str, Any]) -> None:
    """Recursively trace a Hugging Face model's DNA into the Relate store."""
    root_model = str(
        envelope.get("model") or "mshojaei77/gemma-3-4b-persian-v0"
    ).strip()
    try:
        max_depth = max(0, min(10, int(str(envelope.get("depth") or "4").strip())))
    except ValueError:
        max_depth = 4
    token = (
        str(envelope.get("token") or "").strip()
        or os.environ.get("HF_TOKEN", "").strip()
    )

    if not REPO_SLUG_RE.match(root_model):
        raise SystemExit(
            f"licensehop: invalid Hugging Face model repo ID: {root_model!r}"
        )

    visited_models: dict[str, dict[str, Any]] = {}
    lineage_edges: list[dict[str, Any]] = []
    trained_on_edges: list[dict[str, str]] = []
    dataset_ids: set[str] = set()
    licenses_map: dict[str, dict[str, Any]] = {}
    orgs_map: dict[str, dict[str, str]] = {}

    queue: deque[tuple[str, int]] = deque([(root_model, 0)])

    while queue:
        repo_id, depth = queue.popleft()
        if repo_id in visited_models:
            continue

        quoted = urllib.parse.quote(repo_id, safe="/")
        meta = hf_fetch_json(f"{HF_BASE}/api/models/{quoted}?blobs=false", token) or {}

        siblings = meta.get("siblings") or []
        filenames = [
            str(s.get("rfilename"))
            for s in siblings
            if isinstance(s, dict) and s.get("rfilename")
        ]
        weight_format, has_pickle = infer_weight_format(filenames)
        raw_lic = extract_license_from_meta(meta)
        lic_info = classify_license_info(raw_lic)
        licenses_map[lic_info["spdx_id"]] = lic_info

        org = repo_id.split("/", 1)[0] if "/" in repo_id else "huggingface"
        orgs_map[org] = {"name": org, "hf_url": f"{HF_BASE}/{org}"}

        visited_models[repo_id] = {
            "id": repo_id,
            "org": org,
            "declared_license": lic_info["spdx_id"],
            "concluded_license": lic_info["spdx_id"],
            "concluded_tier": lic_info["tier"],
            "concluded_rank": lic_info["rank"],
            "concluded_hops": 0,
            "concluded_source": repo_id,
            "concluded_source_type": "Model",
            "has_divergence": False,
            "has_undeclared_parent": False,
            "has_pickle": has_pickle,
            "gated": bool(meta.get("gated")),
            "downloads": int(meta.get("downloads") or 0),
            "likes": int(meta.get("likes") or 0),
            "pipeline_tag": str(meta.get("pipeline_tag") or ""),
            "weight_format": weight_format,
            "commit_sha": str(meta.get("sha") or ""),
            "hf_url": f"{HF_BASE}/{repo_id}",
        }

        for ds_id in extract_datasets(meta):
            dataset_ids.add(ds_id)
            trained_on_edges.append({"model_id": repo_id, "dataset_id": ds_id})

        if depth < max_depth:
            declared = extract_declared_parents(repo_id, meta, weight_format)
            declared_ids = {e["parent"] for e in declared}
            config_parents = discover_config_parents(
                repo_id, filenames, declared_ids, token
            )
            all_edges = declared + config_parents
            lineage_edges.extend(all_edges)
            for edge in all_edges:
                if edge["parent"] not in visited_models:
                    queue.append((edge["parent"], depth + 1))

    # Fetch referenced dataset licenses
    dataset_rows: list[dict[str, Any]] = []
    for ds_id in sorted(dataset_ids):
        quoted_ds = urllib.parse.quote(ds_id, safe="/")
        ds_meta = hf_fetch_json(f"{HF_BASE}/api/datasets/{quoted_ds}", token) or {}
        ds_lic = classify_license_info(extract_license_from_meta(ds_meta))
        licenses_map[ds_lic["spdx_id"]] = ds_lic
        dataset_rows.append(
            {
                "id": ds_id,
                "declared_license": ds_lic["spdx_id"],
                "hf_url": f"{HF_BASE}/datasets/{ds_id}",
            }
        )

    # Write graph batches via inline MCP client
    if licenses_map:
        client.call(
            "write_cypher",
            {
                "statement": WRITE_LICENSES,
                "parameters": {"rows": list(licenses_map.values())},
            },
        )
    if orgs_map:
        client.call(
            "write_cypher",
            {"statement": WRITE_ORGS, "parameters": {"rows": list(orgs_map.values())}},
        )
    if visited_models:
        client.call(
            "write_cypher",
            {
                "statement": WRITE_MODELS,
                "parameters": {"rows": list(visited_models.values())},
            },
        )
    if dataset_rows:
        client.call(
            "write_cypher",
            {"statement": WRITE_DATASETS, "parameters": {"rows": dataset_rows}},
        )
    if trained_on_edges:
        client.call(
            "write_cypher",
            {"statement": WRITE_TRAINED_ON, "parameters": {"rows": trained_on_edges}},
        )

    edges_by_type: dict[str, list[dict[str, Any]]] = {}
    for edge in lineage_edges:
        edges_by_type.setdefault(edge["rel_type"], []).append(edge)
    for rel_type, rows in edges_by_type.items():
        stmt = WRITE_LINEAGE_TEMPLATES.get(
            rel_type, WRITE_LINEAGE_TEMPLATES["FINE_TUNED_FROM"]
        )
        client.call("write_cypher", {"statement": stmt, "parameters": {"rows": rows}})

    # Fixed-point Cypher license propagation
    client.call("write_cypher", {"statement": PROPAGATE_DATASETS})
    for _ in range(max_depth + 2):
        step = client.call("write_cypher", {"statement": PROPAGATE_STEP})
        updated = int(step["rows"][0].get("updated", 0)) if step.get("rows") else 0
        if updated == 0:
            break
    client.call("write_cypher", {"statement": FINALIZE_DIVERGENCE})
    client.call("write_cypher", {"statement": FINALIZE_UNDECLARED})

    # Read back final audit summary for the root model
    audit_res = client.call(
        "read_cypher",
        {"statement": AUDIT_TARGET, "parameters": {"model_id": root_model}},
    )
    undeclared_res = client.call(
        "read_cypher",
        {"statement": AUDIT_UNDECLARED, "parameters": {"model_id": root_model}},
    )
    row = audit_res["rows"][0] if audit_res.get("rows") else {}
    undeclared_rows = undeclared_res.get("rows") or []

    lines = [
        f"LicenseHop Trace Complete: {root_model}",
        f"  Traced: {len(visited_models)} model(s), {len(lineage_edges)} lineage edge(s), {len(dataset_rows)} dataset(s) (max_depth={max_depth})",
        f"  Declared License:   {row.get('declared_license', 'unknown')}",
        f"  Concluded License:  {row.get('concluded_license', 'unknown')} ({row.get('concluded_tier', 'unknown')})",
        f"  License Divergence: {'YES' if row.get('has_divergence') else 'no'}"
        + (
            f" via {row.get('concluded_source')} ({row.get('concluded_source_type')}, {row.get('concluded_hops')} hop(s))"
            if row.get("has_divergence")
            else ""
        ),
        f"  Undeclared Parents: {'YES' if row.get('has_undeclared_parent') else 'no'}",
        f"  Pickle Weights:     {'YES' if row.get('has_pickle') else 'no'}",
    ]
    for u in undeclared_rows:
        lines.append(
            f"    - [{u.get('rel_type')}] -> {u.get('parent_id')} "
            f"(license={u.get('parent_license')}, source={u.get('evidence_source')})"
        )

    client.call(
        "report_output",
        {
            "text": "\n".join(lines),
            "starters": [
                f"MATCH (m:Model {{id: '{root_model}'}}) RETURN m.id, m.declared_license, m.concluded_license, m.has_divergence, m.has_undeclared_parent",
                "MATCH (m:Model)-[r]->(p:Model) WHERE r.undeclared = true RETURN m.id, type(r), p.id, r.evidence_source",
            ],
        },
    )


def main() -> None:
    client = Client()
    walk(client, client.start())


if __name__ == "__main__":
    main()
