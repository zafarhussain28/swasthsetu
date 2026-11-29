"""Cross-engine TS <-> Python golden scenario parity tests (T-033)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from app.triage.engine import evaluate_triage, evaluate_triage_canonical
from app.triage.rules_loader import get_loaded_rules


def _repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "data" / "scenarios").is_dir():
            return parent
    raise FileNotFoundError("Could not locate data/scenarios directory")


@pytest.mark.golden
def test_golden_parity_with_ts_and_expected() -> None:
    root = _repo_root()
    scenarios_dir = root / "data" / "scenarios"
    files = sorted(scenarios_dir.glob("*.json"))
    assert len(files) >= 1, "No scenario files found in data/scenarios/"

    ts_runner = root / "packages" / "shared" / "dist" / "golden-runner.js"
    assert ts_runner.is_file(), "Build @swasthsetu/shared before running golden parity test"

    proc = subprocess.run(
        ["node", str(ts_runner), "--emit-json"],
        cwd=str(root),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if proc.returncode != 0:
        pytest.fail(f"TS golden runner failed ({proc.returncode}):\n{proc.stdout}\n{proc.stderr}")

    ts_map: dict[str, str] = json.loads(proc.stdout)
    loaded = get_loaded_rules()
    total = 0

    for file_path in files:
        scenarios: list[dict[str, Any]] = json.loads(file_path.read_text(encoding="utf-8"))
        for scenario in scenarios:
            total += 1
            sid = str(scenario["id"])
            assert sid in ts_map, f"Missing scenario '{sid}' in TS runner output"

            py_canon = evaluate_triage_canonical(scenario["inputs"], loaded)
            ts_canon = ts_map[sid]
            if py_canon != ts_canon:
                pytest.fail(
                    f"FIRST PARITY MISMATCH at {file_path.name} scenario '{sid}':\n"
                    f"TS OUTPUT : {ts_canon}\n"
                    f"PY OUTPUT : {py_canon}"
                )

            py_out = evaluate_triage(scenario["inputs"], loaded)
            expected = scenario.get("expected", {})
            if "level" in expected:
                assert py_out["level"] == expected["level"], f"{sid} level mismatch"
            if "urgency" in expected:
                assert py_out["urgency"] == expected["urgency"], f"{sid} urgency mismatch"
            if "news2_score" in expected:
                assert py_out["news2_score"] == expected["news2_score"], (
                    f"{sid} news2_score mismatch"
                )
            if "fired_rule_ids" in expected:
                assert py_out["fired_rule_ids"] == sorted(expected["fired_rule_ids"]), (
                    f"{sid} fired_rule_ids"
                )
            if "must_fire" in expected:
                fired_set = set(py_out["fired_rule_ids"])
                missing = set(expected["must_fire"]) - fired_set
                assert not missing, f"{sid} missing must_fire rules: {missing}"

    assert total >= 140
