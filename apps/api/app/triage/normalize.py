"""Pure input normalization, integer F->C conversion, and pathway routing (T-032)."""

from __future__ import annotations

import math
import re
from typing import Any, Literal, cast

from app.triage.ast_eval import AstContext, evaluate_ast
from app.triage.models import (
    AgePathway,
    ConsciousnessLevel,
    DangerSignAnswer,
    EffectiveVitals,
    NormalizedTriageInput,
    Pathway,
    Sex,
)

_TENTHS_RE = re.compile(r"^(-?\d+)(?:\.(\d))?$")
_CONSCIOUSNESS_SET = {"alert", "new_confusion", "voice", "pain", "unresponsive"}
_SEX_SET = {"M", "F", "O", "U"}
_VITAL_FIELDS = {"pulse", "sbp", "dbp", "spo2", "temp_dc", "resp_rate", "consciousness"}


def _require_non_negative_int(value: Any, field: str) -> int | None:
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise ValueError(f"Field '{field}' must be a non-negative integer, got: {value!r}")
    return value


def _require_strict_int(value: Any, field: str) -> int | None:
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValueError(f"Vital field '{field}' must be an integer, got: {value!r}")
    return value


def parse_tenths_decimal(value: int | float | str, field: str) -> int:
    """Parse number/string with at most 1 decimal digit into exact integer tenths."""
    if isinstance(value, bool):
        raise ValueError(f"Field '{field}' must have at most 1 decimal place, got: {value!r}")
    if isinstance(value, int):
        return value * 10
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Field '{field}' must be finite, got: {value!r}")
        raw_str = str(value)
    elif isinstance(value, str):
        raw_str = value.strip()
    else:
        raise ValueError(f"Field '{field}' invalid type: {value!r}")

    match = _TENTHS_RE.match(raw_str)
    if not match:
        raise ValueError(f"Field '{field}' must have at most 1 decimal place, got: {value!r}")
    whole = int(match.group(1))
    tenth = int(match.group(2)) if match.group(2) else 0
    return whole * 10 - tenth if whole < 0 else whole * 10 + tenth


def fahrenheit_tenths_to_celsius_tenths(temp_df: int) -> int:
    """Convert Fahrenheit integer tenths to Celsius integer tenths with half-up rounding."""
    numerator = (temp_df - 320) * 5
    if numerator >= 0:
        return (numerator + 4) // 9
    return -((-numerator + 4) // 9)


def _resolve_temp_dc(
    raw_temp_dc: Any, raw_temp_c: Any, raw_temp_f: Any
) -> int | None:
    if raw_temp_dc is not None:
        return _require_strict_int(raw_temp_dc, "temp_dc")
    if raw_temp_c is not None:
        return parse_tenths_decimal(raw_temp_c, "temp_c")
    if raw_temp_f is not None:
        temp_df = parse_tenths_decimal(raw_temp_f, "temp_f")
        return fahrenheit_tenths_to_celsius_tenths(temp_df)
    return None


def _resolve_age(
    inputs: dict[str, Any], rules: dict[str, Any]
) -> tuple[int, int, int, int, int, AgePathway]:
    factors = rules["age_pathways"]["conversion_factors"]
    days_per_year = int(factors["days_per_year"])
    days_per_month = int(factors["days_per_month"])
    months_per_year = int(factors["months_per_year"])

    d_opt = _require_non_negative_int(inputs.get("age_days"), "age_days")
    m_opt = _require_non_negative_int(inputs.get("age_months"), "age_months")
    y_opt = _require_non_negative_int(inputs.get("age_years"), "age_years")

    if d_opt is None and m_opt is None and y_opt is None:
        raise ValueError("At least one of age_days, age_months, or age_years must be provided")

    age_days = d_opt or 0
    age_months = m_opt or 0
    age_years = y_opt or 0
    raw_total_months = age_years * months_per_year + age_months

    if raw_total_months == 0 and age_days <= 28:
        canonical_months = 0
        resolved_years = 0
    elif raw_total_months == 0 and age_days >= 29:
        if age_days < days_per_year:
            canonical_months = age_days // days_per_month
            resolved_years = 0
        else:
            resolved_years = age_days // days_per_year
            canonical_months = resolved_years * months_per_year + min(
                months_per_year - 1, (age_days % days_per_year) // days_per_month
            )
    else:
        canonical_months = raw_total_months
        resolved_years = raw_total_months // months_per_year

    effective_age_days = (
        age_days if (age_days > 0 or canonical_months == 0) else canonical_months * days_per_month
    )

    matched = []
    for band in rules["age_pathways"]["primary_bands"]:
        min_d = band["min_age_days"]
        max_d = band["max_age_days"]
        min_m = band["min_months"]
        max_m = band["max_months"]
        day_ok = (min_d is None or effective_age_days >= min_d) and (
            max_d is None or effective_age_days <= max_d
        )
        month_ok = (min_m is None or canonical_months >= min_m) and (
            max_m is None or canonical_months <= max_m
        )
        if day_ok and month_ok:
            matched.append(band)

    if len(matched) != 1:
        raise ValueError(
            f"Age routing ambiguity: matched {len(matched)} bands "
            f"for days={effective_age_days}, months={canonical_months}"
        )

    return (
        age_days,
        age_months,
        resolved_years,
        canonical_months,
        effective_age_days,
        cast(AgePathway, matched[0]["pathway"]),
    )


def normalize(inputs: dict[str, Any], rules: dict[str, Any]) -> NormalizedTriageInput:
    """Normalize clinical intake inputs identically to TypeScript `normalize`."""
    (
        age_days,
        age_months,
        age_years,
        canonical_months,
        effective_age_days,
        primary_pathway,
    ) = _resolve_age(inputs, rules)

    sex_raw = inputs.get("sex") or "U"
    if sex_raw not in _SEX_SET:
        raise ValueError(f"Invalid sex value: {sex_raw!r}")
    sex = cast(Sex, sex_raw)
    is_pregnant = bool(inputs.get("is_pregnant", False))
    postpartum_weeks = _require_non_negative_int(
        inputs.get("postpartum_weeks"), "postpartum_weeks"
    )

    raw_vitals = inputs.get("vitals") or {}
    consciousness_raw = raw_vitals.get("consciousness")
    if consciousness_raw is not None and consciousness_raw not in _CONSCIOUSNESS_SET:
        raise ValueError(f"Invalid consciousness value: {consciousness_raw!r}")

    not_measured_list: list[str] = []
    for field in inputs.get("not_measured") or []:
        canonical_field = "temp_dc" if field in ("temp_c", "temp_f") else field
        if canonical_field not in _VITAL_FIELDS:
            raise ValueError(f"Invalid field in not_measured: {field}")
        if canonical_field not in not_measured_list:
            not_measured_list.append(canonical_field)
    not_measured_set = set(not_measured_list)

    vitals = EffectiveVitals(
        pulse=None
        if "pulse" in not_measured_set
        else _require_strict_int(raw_vitals.get("pulse"), "pulse"),
        sbp=None
        if "sbp" in not_measured_set
        else _require_strict_int(raw_vitals.get("sbp"), "sbp"),
        dbp=None
        if "dbp" in not_measured_set
        else _require_strict_int(raw_vitals.get("dbp"), "dbp"),
        spo2=None
        if "spo2" in not_measured_set
        else _require_strict_int(raw_vitals.get("spo2"), "spo2"),
        temp_dc=None
        if "temp_dc" in not_measured_set
        else _resolve_temp_dc(
            raw_vitals.get("temp_dc"),
            raw_vitals.get("temp_c"),
            raw_vitals.get("temp_f"),
        ),
        resp_rate=None
        if "resp_rate" in not_measured_set
        else _require_strict_int(raw_vitals.get("resp_rate"), "resp_rate"),
        consciousness=None
        if "consciousness" in not_measured_set
        else cast(ConsciousnessLevel | None, consciousness_raw),
        on_supplemental_o2=bool(raw_vitals.get("on_supplemental_o2", False)),
    )

    symptoms = tuple(sorted(set(inputs.get("symptoms") or [])))
    known_conditions = tuple(sorted(set(inputs.get("known_conditions") or [])))

    danger_signs: dict[str, DangerSignAnswer] = {}
    danger_signs_yes: list[str] = []
    danger_signs_not_sure: list[str] = []
    raw_ds = inputs.get("danger_signs") or {}
    for key in sorted(raw_ds.keys()):
        raw_ans = raw_ds[key]
        if raw_ans is True or raw_ans == "yes":
            norm_ans: DangerSignAnswer = "yes"
            danger_signs_yes.append(key)
        elif raw_ans is False or raw_ans == "no":
            norm_ans = "no"
        elif raw_ans == "not_sure":
            norm_ans = "not_sure"
            danger_signs_not_sure.append(key)
        else:
            raise ValueError(f"Invalid danger_sign answer for '{key}': {raw_ans!r}")
        danger_signs[key] = norm_ans

    stage_raw = inputs.get("stage") or "A"
    if stage_raw not in ("A", "B"):
        raise ValueError(f"Invalid stage value: {stage_raw!r}")
    stage: Literal["A", "B"] = "B" if stage_raw == "B" else "A"

    base = NormalizedTriageInput(
        age_days=age_days,
        age_months=age_months,
        age_years=age_years,
        canonical_months=canonical_months,
        effective_age_days=effective_age_days,
        postpartum_weeks=postpartum_weeks,
        sex=sex,
        is_pregnant=is_pregnant,
        known_conditions=known_conditions,
        primary_pathway=primary_pathway,
        maternal_active=False,
        active_pathways=(primary_pathway,),
        vitals=vitals,
        not_measured=tuple(sorted(not_measured_list)),
        symptoms=symptoms,
        danger_signs=danger_signs,
        danger_signs_yes=tuple(danger_signs_yes),
        danger_signs_not_sure=tuple(danger_signs_not_sure),
        stage=stage,
        phrase_hits=tuple(inputs.get("phrase_hits") or ()),
        ml_result=inputs.get("ml_result"),
    )

    maternal_active = evaluate_ast(
        rules["age_pathways"]["maternal_overlay"]["condition"],
        AstContext(normalized=base, effective_vitals=vitals, any_news2_score_3=False),
    )
    active_pathways: tuple[Pathway, ...] = (
        (primary_pathway, "maternal") if maternal_active else (primary_pathway,)
    )

    return NormalizedTriageInput(
        age_days=base.age_days,
        age_months=base.age_months,
        age_years=base.age_years,
        canonical_months=base.canonical_months,
        effective_age_days=base.effective_age_days,
        postpartum_weeks=base.postpartum_weeks,
        sex=base.sex,
        is_pregnant=base.is_pregnant,
        known_conditions=base.known_conditions,
        primary_pathway=base.primary_pathway,
        maternal_active=maternal_active,
        active_pathways=active_pathways,
        vitals=base.vitals,
        not_measured=base.not_measured,
        symptoms=base.symptoms,
        danger_signs=base.danger_signs,
        danger_signs_yes=base.danger_signs_yes,
        danger_signs_not_sure=base.danger_signs_not_sure,
        stage=base.stage,
        phrase_hits=base.phrase_hits,
        ml_result=base.ml_result,
    )
