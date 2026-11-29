"""Batch CLI helper emitting canonical triage JSON per scenario for cross-engine parity."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from app.triage.engine import evaluate_triage_canonical
from app.triage.rules_loader import get_loaded_rules


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: cli_parity.py <scenarios_dir_or_file>", file=sys.stderr)
        return 2

    target = Path(sys.argv[1])
    files = sorted(target.glob("*.json")) if target.is_dir() else [target]
    loaded = get_loaded_rules()
    out: dict[str, str] = {}

    for path in files:
        items: list[dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))
        for scenario in items:
            sid = str(scenario["id"])
            out[sid] = evaluate_triage_canonical(scenario["inputs"], loaded)

    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
