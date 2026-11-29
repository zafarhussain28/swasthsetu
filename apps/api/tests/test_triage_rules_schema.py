"""Schema, completeness, traceability, and review-status tests for triage_rules.v1.json (T-030)."""

from __future__ import annotations

from typing import Any

from app.triage.rules_loader import (
    canonical_json_str,
    compute_rules_hash,
    get_loaded_rules,
    load_reason_keys_manifest,
)

VALID_REVIEW_STATUSES = {"pending", "approved", "changed", "rejected"}


def _collect_review_statuses(node: Any, path: str, out: list[tuple[str, str]]) -> None:
    if isinstance(node, list):
        for idx, item in enumerate(node):
            _collect_review_statuses(item, f"{path}[{idx}]", out)
    elif isinstance(node, dict):
        if "clinician_review" in node:
            out.append((path, str(node["clinician_review"])))
        for v_key, v in node.items():
            if isinstance(v, dict | list):
                _collect_review_statuses(v, f"{path}.{v_key}", out)


def _collect_reason_keys(node: Any, out: set[str]) -> None:
    if isinstance(node, list):
        for item in node:
            _collect_reason_keys(item, out)
    elif isinstance(node, dict):
        for k, v in node.items():
            if (k == "reason_key" or k.endswith("_reason_key")) and isinstance(v, str):
                out.add(v)
            else:
                _collect_reason_keys(v, out)


def _assert_integer_domain_complete(
    bands: list[dict[str, Any]], domain_min: int, domain_max: int, label: str
) -> None:
    for x in range(domain_min, domain_max + 1):
        matches = [
            b
            for b in bands
            if (b["min"] is None or x >= b["min"]) and (b["max"] is None or x <= b["max"])
        ]
        assert len(matches) == 1, f"{label} value {x} matched {len(matches)} bands"


def test_rules_schema_and_hash() -> None:
    loaded = get_loaded_rules()
    assert loaded.rules["version"] == "1.0.0"
    assert len(loaded.rules_hash) == 64
    assert loaded.rules_hash == compute_rules_hash(loaded.rules)
    assert isinstance(canonical_json_str(loaded.rules), str)


def test_review_statuses_valid_enum_everywhere() -> None:
    loaded = get_loaded_rules()
    statuses: list[tuple[str, str]] = []
    _collect_review_statuses(loaded.rules, "root", statuses)
    assert len(statuses) >= 80
    for path, status in statuses:
        assert status in VALID_REVIEW_STATUSES, f"Invalid clinician_review at {path}: {status}"


def test_unique_ids_and_proposed_additions_inactive() -> None:
    rules = get_loaded_rules().rules
    ids = (
        [item["id"] for item in rules["danger_signs"]]
        + [item["id"] for item in rules["rules"]]
        + [item["id"] for item in rules["proposed_additions"]]
    )
    assert len(ids) == len(set(ids))
    for proposed in rules["proposed_additions"]:
        assert proposed["active"] is False


def test_news2_bands_complete_and_disjoint() -> None:
    rules = get_loaded_rules().rules
    tables = rules["news2"]["tables"]
    bounds = rules["vital_validation"]["default_bounds"]

    for field in ("resp_rate", "spo2", "sbp", "pulse", "temp_dc"):
        _assert_integer_domain_complete(
            tables[field],
            bounds[field]["hard_min"],
            bounds[field]["hard_max"],
            f"NEWS2 {field}",
        )

    o2_values = [item["value"] for item in tables["on_supplemental_o2"]]
    assert set(o2_values) == {False, True} and len(o2_values) == 2

    c_values = [v for item in tables["consciousness"] for v in item["values"]]
    expected_c = set(rules["vital_validation"]["consciousness_values"])
    assert set(c_values) == expected_c and len(c_values) == len(expected_c)


def test_age_pathways_complete_and_disjoint() -> None:
    bands = get_loaded_rules().rules["age_pathways"]["primary_bands"]

    def match(age_days: int, canonical_months: int) -> list[str]:
        out: list[str] = []
        for band in bands:
            day_ok = (band["min_age_days"] is None or age_days >= band["min_age_days"]) and (
                band["max_age_days"] is None or age_days <= band["max_age_days"]
            )
            month_ok = (
                band["min_months"] is None or canonical_months >= band["min_months"]
            ) and (band["max_months"] is None or canonical_months <= band["max_months"])
            if day_ok and month_ok:
                out.append(band["pathway"])
        return out

    for d in range(0, 29):
        assert match(d, 0) == ["neonate"]
    for d in range(29, 60):
        assert match(d, d // 30) == ["child"]
    for m in range(2, 60):
        assert match(m * 30, m) == ["child"]
    for m in range(60, 192):
        assert match(m * 30, m) == ["older_child"]
    for m in range(192, 1441):
        assert match(m * 30, m) == ["adult"]


def test_child_fast_breathing_complete_and_disjoint() -> None:
    rules = get_loaded_rules().rules["rules"]
    fb_rules = [r for r in rules if r["category"] == "child_fast_breathing"]
    assert len(fb_rules) == 3

    for m in range(0, 60):
        matched = 0
        for r in fb_rules:
            age_clause = r["condition"]["conditions"][0]
            if (age_clause["op"] == "lt" and m < age_clause["value"]) or (
                age_clause["op"] == "between" and age_clause["min"] <= m <= age_clause["max"]
            ):
                matched += 1
        assert matched == 1, f"Month {m} matched {matched} fast-breathing bands"


def test_reason_keys_and_temp_vectors() -> None:
    rules = get_loaded_rules().rules
    used: set[str] = set()
    _collect_reason_keys(rules, used)
    manifest = load_reason_keys_manifest()
    missing = used - manifest
    assert not missing, f"Unregistered reason keys: {missing}"

    for vec in rules["units"]["temperature_conversion"]["test_vectors"]:
        assert ((vec["input_f_tenths"] - 320) * 5 + 4) // 9 == vec["expected_temp_dc"]
