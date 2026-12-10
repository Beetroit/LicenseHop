"""Demo application referencing verified ancestry-clean permissive models.

Both models are verified in `data/hf-ecosystem.rl` as `has_divergence = false`,
`concluded_tier = 'permissive'`, `has_undeclared_parent = false`, and
`has_pickle = false`. Passes `licensehop scan-repo --fail-on-divergence` cleanly.
"""

from __future__ import annotations

CHAT_MODEL = "Qwen/Qwen3-4B-Instruct-2507"
EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5"


def load_models() -> tuple[object, object]:
    from transformers import AutoModel, AutoModelForCausalLM  # type: ignore[import-not-found]

    chat = AutoModelForCausalLM.from_pretrained("Qwen/Qwen3-4B-Instruct-2507")
    embedder = AutoModel.from_pretrained("BAAI/bge-small-en-v1.5")
    return chat, embedder
