"""Unit tests for the pure Python triage engine (T-032)."""

from __future__ import annotations

import hashlib

import pytest

from app.triage.engine import assert_no_floats, evaluate_triage, evaluate_triage_canonical
from app.triage.normalize import (
    fahrenheit_tenths_to_celsius_tenths,
    normalize,
    parse_tenths_decimal,
)
from app.triage.rules_loader import canonical_json_str, get_loaded_rules


def _normal_adult() -> dict[str, object]:
    return {
        "age_years": 32,
        "sex": "M",
        "vitals": {
            "pulse": 72,
            "sbp": 120,
            "dbp": 80,
            "spo2": 98,
            "temp_dc": 370,
            "resp_rate": 16,
            "consciousness": "alert",
            "on_supplemental_o2": False,
        },
        "danger_signs": {},
        "symptoms": [],
    }


def test_integer_temp_conversion_and_validation() -> None:
    loaded = get_loaded_rules()
    assert fahrenheit_tenths_to_celsius_tenths(986) == 370
    assert fahrenheit_tenths_to_celsius_tenths(1004) == 380
    assert fahrenheit_tenths_to_celsius_tenths(1008) == 382
    assert fahrenheit_tenths_to_celsius_tenths(1022) == 390
    assert parse_tenths_decimal("100.4", "temp_f") == 1004
    assert parse_tenths_decimal(38.2, "temp_c") == 382

    with pytest.raises(ValueError):
        parse_tenths_decimal("38.25", "temp_c")
    with pytest.raises(ValueError):
        normalize({"age_years": 30, "vitals": {"pulse": 72.5}}, loaded.rules)
    with pytest.raises(ValueError):
        normalize({"age_years": 30, "vitals": {"pulse": True}}, loaded.rules)


def test_canonical_json_vector_no_floats_and_deterministic_order() -> None:
    vector = {
        "z_unicode": "आपातकाल అత్యవసరం",
        "a_nested": {"b": 2, "a": 1},
        "m_list": [3, True, None, "ok"],
    }
    canonical = canonical_json_str(vector)
    assert (
        canonical
        == '{"a_nested":{"a":1,"b":2},"m_list":[3,true,null,"ok"],"z_unicode":"आपातकाल అత్యవసరం"}'
    )
    assert (
        hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        == "e90eb0a08dad0f228911bf61e505d9271374133942489d4dd02247674c52ac22"
    )
    with pytest.raises(ValueError):
        assert_no_floats({"ok": 1, "bad": 1.5})

    loaded = get_loaded_rules()
    base = _normal_adult()
    complex_in = {
        **base,
        "sex": "F",
        "symptoms": ["epigastric_pain"],
        "danger_signs": {"chest_pain": "not_sure", "severe_bleeding": "yes"},
        "vitals": {**base["vitals"], "spo2": 90, "resp_rate": 8},  # type: ignore[dict-item]
    }
    res = evaluate_triage(complex_in, loaded)
    assert res["level"] == "RED"
    assert res["urgency"] == "immediate"
    assert res["fired_rule_ids"] == sorted(res["fired_rule_ids"])
    assert res["flags"] == sorted(res["flags"])
    assert evaluate_triage_canonical(base, loaded) == evaluate_triage_canonical(base, loaded)


def test_pathways_and_stage_b_upgrade_only() -> None:
    loaded = get_loaded_rules()
    base = _normal_adult()

    older = evaluate_triage(
        {
            "age_years": 10,
            "vitals": {
                "pulse": 131,
                "spo2": 98,
                "resp_rate": 18,
                "temp_dc": 370,
                "consciousness": "alert",
            },
        },
        loaded,
    )
    assert older["level"] == "YELLOW"
    assert older["urgency"] == "same_day"
    assert older["news2_score"] is None
    assert older["fired_rule_ids"] == ["older_child_single3_yellow"]

    stage_b = evaluate_triage(
        {
            **base,
            "danger_signs": {"chest_pain": "yes"},
            "stage": "B",
            "ml_result": {"level_hint": "GREEN", "probability": 0.05},
        },
        loaded,
    )
    assert stage_b["level"] == "RED"
    assert stage_b["urgency"] == "immediate"


def test_engine_obeys_rules_config_ids_and_thresholds_without_hardcoding() -> None:
    import copy
    import re
    from pathlib import Path

    loaded = get_loaded_rules()
    spo2_rule = next(r for r in loaded.rules["rules"] if r["id"] == "adult_hard_red_spo2_le_91")
    assert spo2_rule["condition"] == {"op": "lte", "field": "vitals.spo2", "value": 91}
    assert loaded.rules["news2"]["aggregate_mapping"]["red_min_score"] == 7

    exact_adult = evaluate_triage(
        {
            "age_years": 35,
            "sex": "F",
            "vitals": {
                "spo2": 89,
                "resp_rate": 26,
                "sbp": 88,
                "temp_c": 38.5,
                "pulse": 115,
                "consciousness": "alert",
                "on_supplemental_o2": False,
            },
            "symptoms": ["breathing_difficulty"],
            "danger_signs": {"severe_breathing_difficulty": "yes"},
        },
        loaded,
    )
    assert exact_adult["level"] == "RED"
    assert exact_adult["news2_score"] == 12
    assert exact_adult["fired_rule_ids"] == [
        "adult_hard_red_rr_le_8_or_ge_25",
        "adult_hard_red_sbp_le_90",
        "adult_hard_red_spo2_le_91",
        "news2_ge_7",
        "news2_single_param_3",
        "severe_breathing_difficulty",
    ]

    mutated = copy.deepcopy(loaded.rules)
    target_rule = next(r for r in mutated["rules"] if r["id"] == "adult_hard_red_spo2_le_91")
    target_rule["id"] = "renamed_spo2_rule_lt_86"
    target_rule["condition"]["value"] = 85
    mutated["news2"]["tables"]["spo2"][0]["max"] = 85
    mutated["news2"]["tables"]["spo2"][1]["min"] = 86

    custom_loaded = type(loaded)(rules=mutated, rules_hash=loaded.rules_hash)
    base_vitals = _normal_adult()["vitals"]
    assert isinstance(base_vitals, dict)
    at89 = evaluate_triage(
        {**_normal_adult(), "vitals": {**base_vitals, "spo2": 89}},
        custom_loaded,
    )
    assert "adult_hard_red_spo2_le_91" not in at89["fired_rule_ids"]
    assert "renamed_spo2_rule_lt_86" not in at89["fired_rule_ids"]

    at84 = evaluate_triage(
        {**_normal_adult(), "vitals": {**base_vitals, "spo2": 84}},
        custom_loaded,
    )
    assert "renamed_spo2_rule_lt_86" in at84["fired_rule_ids"]
    assert at84["level"] == "RED"

    triage_dir = Path(__file__).resolve().parents[1] / "app" / "triage"
    for py_file in triage_dir.glob("*.py"):
        src = py_file.read_text(encoding="utf-8")
        assert not re.search(
            r"le_90|news2_aggregate_7_plus|adult_hard_red_", src
        ), f"Unexpected literal in {py_file}"
