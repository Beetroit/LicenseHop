"""Demo application referencing models with upstream license & undeclared-parent risks.

Used by `.github/workflows/ai-bom-gate.yml` to verify that `licensehop scan-repo`
catches both multi-hop non-commercial weight taint and hidden `adapter_config.json`
parents and exits non-zero under `--fail-on-divergence`.
"""

from __future__ import annotations

PRIMARY_MODEL = "Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF"
PERSIAN_ADAPTER = "mshojaei77/gemma-3-4b-persian-v0"


def load_models() -> tuple[object, object]:
    from transformers import AutoModelForCausalLM  # type: ignore[import-not-found]

    primary = AutoModelForCausalLM.from_pretrained(
        "Kujira/Underdog-Saluki-27B-1.0-MTP-Abliterated-GGUF"
    )
    adapter = AutoModelForCausalLM.from_pretrained("mshojaei77/gemma-3-4b-persian-v0")
    return primary, adapter
