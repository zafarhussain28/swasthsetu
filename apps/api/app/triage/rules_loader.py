"""Load and validate `packages/shared/triage_rules.v1.json` against its JSON Schema."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator


def _find_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "packages" / "shared" / "triage_rules.v1.json").is_file():
            return parent
    raise FileNotFoundError("Could not locate packages/shared/triage_rules.v1.json")


def canonical_json_str(value: Any) -> str:
    """Serialize any JSON-compatible structure with sorted keys and no extra whitespace."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_rules_hash(rules: dict[str, Any]) -> str:
    """Compute SHA-256 hex digest of canonicalized triage rules."""
    return hashlib.sha256(canonical_json_str(rules).encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class LoadedTriageRules:
    rules: dict[str, Any]
    rules_hash: str


def validate_and_load_rules(rules_path: Path, schema_path: Path) -> LoadedTriageRules:
    """Validate triage rules JSON against Draft 2020-12 JSON Schema and compute rules_hash."""
    rules_data = json.loads(rules_path.read_text(encoding="utf-8"))
    schema_data = json.loads(schema_path.read_text(encoding="utf-8"))

    validator = Draft202012Validator(schema_data)
    errors = sorted(validator.iter_errors(rules_data), key=lambda err: list(err.path))
    if errors:
        formatted = "; ".join(
            f"/{'/'.join(str(p) for p in err.path)}: {err.message}" for err in errors
        )
        raise ValueError(f"Invalid triage_rules.v1.json against schema: {formatted}")

    return LoadedTriageRules(rules=rules_data, rules_hash=compute_rules_hash(rules_data))


@lru_cache(maxsize=1)
def get_loaded_rules() -> LoadedTriageRules:
    """Load and cache default shared triage rules at module/runtime startup."""
    root = _find_repo_root()
    shared_dir = root / "packages" / "shared"
    return validate_and_load_rules(
        shared_dir / "triage_rules.v1.json",
        shared_dir / "triage_rules.schema.json",
    )


def load_reason_keys_manifest() -> set[str]:
    """Load the generated reason keys manifest."""
    root = _find_repo_root()
    raw = (root / "packages" / "shared" / "reason_keys.generated.json").read_text(encoding="utf-8")
    data = json.loads(raw)
    return set(data["keys"])
