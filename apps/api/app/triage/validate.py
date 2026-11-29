"""Pure vital bounds and cross-field validation (T-032)."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from app.triage.models import EffectiveVitals, NormalizedTriageInput, ValidationResult

_NUMERIC_VITAL_FIELDS = ("pulse", "sbp", "dbp", "spo2", "temp_dc", "resp_rate")


def _null_vital(effective: EffectiveVitals, field: str) -> EffectiveVitals:
    if field == "pulse":
        return replace(effective, pulse=None)
    if field == "sbp":
        return replace(effective, sbp=None)
    if field == "dbp":
        return replace(effective, dbp=None)
    if field == "spo2":
        return replace(effective, spo2=None)
    if field == "temp_dc":
        return replace(effective, temp_dc=None)
    if field == "resp_rate":
        return replace(effective, resp_rate=None)
    if field == "consciousness":
        return replace(effective, consciousness=None)
    raise ValueError(f"Unsupported vital field to clear: {field}")


def _bounds_for_field(
    field: str, normalized: NormalizedTriageInput, rules: dict[str, Any]
) -> dict[str, Any]:
    if field == "resp_rate" and normalized.primary_pathway == "neonate":
        return dict(rules["vital_validation"]["pathway_overrides"]["neonate"]["resp_rate"])
    return dict(rules["vital_validation"]["default_bounds"][field])


def validate(normalized: NormalizedTriageInput, rules: dict[str, Any]) -> ValidationResult:
    """Validate physiological hard blocks, pathway overrides, and confirm prompts."""
    effective = normalized.vitals
    hard_blocks: list[dict[str, str]] = []
    confirm_prompts: list[dict[str, str]] = []
    invalid_set: set[str] = set()

    for field in _NUMERIC_VITAL_FIELDS:
        val = getattr(effective, field)
        if val is None:
            continue
        bounds = _bounds_for_field(field, normalized, rules)
        if val < bounds["hard_min"] or val > bounds["hard_max"]:
            hard_blocks.append(
                {"field": field, "reason_key": "triage.reason.invalid_vital_hard_block"}
            )
            invalid_set.add(field)
            effective = _null_vital(effective, field)
            continue
        c_min = bounds["confirm_min"]
        c_max = bounds["confirm_max"]
        if (c_min is not None and val < c_min) or (c_max is not None and val > c_max):
            confirm_prompts.append(
                {"field": field, "reason_key": "triage.reason.confirm_vital_implausible"}
            )

    for cross in rules["vital_validation"]["cross_field_blocks"]:
        field_a = cross["field_a"]
        field_b = cross["field_b"]
        a = getattr(effective, field_a)
        b = getattr(effective, field_b)
        if a is None or b is None:
            continue
        op = cross["op"]
        triggered = (
            (op == "gte" and a >= b)
            or (op == "gt" and a > b)
            or (op == "lte" and a <= b)
            or (op == "lt" and a < b)
            or (op == "eq" and a == b)
        )
        if triggered:
            hard_blocks.append({"field": field_a, "reason_key": cross["reason_key"]})
            invalid_set.add(field_a)
            effective = _null_vital(effective, field_a)

    return ValidationResult(
        effective_vitals=effective,
        hard_blocks=tuple(hard_blocks),
        confirm_prompts=tuple(confirm_prompts),
        invalid_fields=tuple(sorted(invalid_set)),
    )
