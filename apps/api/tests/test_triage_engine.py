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
