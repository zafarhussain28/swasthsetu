"""Closed 10-operator AST evaluator mirroring `packages/shared/src/triage/ast.ts`."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.triage.models import EffectiveVitals, NormalizedTriageInput


@dataclass(frozen=True)
class AstContext:
    normalized: NormalizedTriageInput
    effective_vitals: EffectiveVitals
    any_news2_score_3: bool


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _resolve_field(field: str, ctx: AstContext) -> Any:
    if field == "is_pregnant":
        return ctx.normalized.is_pregnant
    if field == "postpartum_weeks":
        return ctx.normalized.postpartum_weeks
    if field == "sex":
        return ctx.normalized.sex
    if field == "known_conditions":
        return ctx.normalized.known_conditions
    if field == "symptoms":
        return ctx.normalized.symptoms
    if field == "danger_signs_yes":
        return ctx.normalized.danger_signs_yes
    if field == "age.years":
        return ctx.normalized.age_years
    if field == "age.canonical_months":
        return ctx.normalized.canonical_months
    if field == "age.effective_days":
        return ctx.normalized.effective_age_days
    if field == "derived.any_news2_score_3":
        return ctx.any_news2_score_3
    if field == "vitals.pulse":
        return ctx.effective_vitals.pulse
    if field == "vitals.sbp":
        return ctx.effective_vitals.sbp
    if field == "vitals.dbp":
        return ctx.effective_vitals.dbp
    if field == "vitals.spo2":
        return ctx.effective_vitals.spo2
    if field == "vitals.temp_dc":
        return ctx.effective_vitals.temp_dc
    if field == "vitals.resp_rate":
        return ctx.effective_vitals.resp_rate
    if field == "vitals.consciousness":
        return ctx.effective_vitals.consciousness
    if field == "vitals.on_supplemental_o2":
        return ctx.effective_vitals.on_supplemental_o2
    raise ValueError(f"Unknown AST field reference: {field}")


def evaluate_ast(condition: dict[str, Any], ctx: AstContext) -> bool:
    """Evaluate a closed-operator AST condition node against normalized clinical context."""
    op = condition["op"]
    if op == "and":
        return all(evaluate_ast(sub, ctx) for sub in condition["conditions"])
    if op == "or":
        return any(evaluate_ast(sub, ctx) for sub in condition["conditions"])
    if op == "not":
        return not evaluate_ast(condition["condition"], ctx)
    if op in ("lt", "lte", "gt", "gte"):
        actual = _resolve_field(condition["field"], ctx)
        target = condition["value"]
        if not _is_strict_int(actual) or not _is_strict_int(target):
            return False
        if op == "lt":
            return bool(actual < target)
        if op == "lte":
            return bool(actual <= target)
        if op == "gt":
            return bool(actual > target)
        return bool(actual >= target)
    if op == "eq":
        actual = _resolve_field(condition["field"], ctx)
        if actual is None:
            return False
        return bool(actual == condition["value"])
    if op == "between":
        actual = _resolve_field(condition["field"], ctx)
        if not _is_strict_int(actual):
            return False
        return bool(condition["min"] <= actual <= condition["max"])
    if op == "in":
        actual = _resolve_field(condition["field"], ctx)
        if actual is None:
            return False
        values = condition["values"]
        if isinstance(actual, tuple | list):
            return any(item in values for item in actual)
        return actual in values
    raise ValueError(f"Unsupported AST operator: {op}")
