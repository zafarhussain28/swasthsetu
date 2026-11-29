"""Pure data types for the Python triage engine (T-032)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

TriageLevel = Literal["RED", "YELLOW", "GREEN"]
UrgencyLevel = Literal["none", "same_day", "immediate"]
AgePathway = Literal["neonate", "child", "older_child", "adult"]
Pathway = Literal["neonate", "child", "older_child", "adult", "maternal"]
ConsciousnessLevel = Literal["alert", "new_confusion", "voice", "pain", "unresponsive"]
DangerSignAnswer = Literal["yes", "no", "not_sure"]
Sex = Literal["M", "F", "O", "U"]
TriageLayer = Literal[
    "validation",
    "hard_rule",
    "danger_sign",
    "pathway",
    "missing_data",
    "atypical",
    "stage_b",
]

TRIAGE_ENGINE_VERSION = "1.0.0"

LEVEL_RANK: dict[TriageLevel, int] = {"GREEN": 0, "YELLOW": 1, "RED": 2}


def max_level(a: TriageLevel, b: TriageLevel) -> TriageLevel:
    return a if LEVEL_RANK[a] >= LEVEL_RANK[b] else b


@dataclass(frozen=True)
class EffectiveVitals:
    pulse: int | None
    sbp: int | None
    dbp: int | None
    spo2: int | None
    temp_dc: int | None
    resp_rate: int | None
    consciousness: ConsciousnessLevel | None
    on_supplemental_o2: bool


@dataclass(frozen=True)
class NormalizedTriageInput:
    age_days: int
    age_months: int
    age_years: int
    canonical_months: int
    effective_age_days: int
    postpartum_weeks: int | None
    sex: Sex
    is_pregnant: bool
    known_conditions: tuple[str, ...]
    primary_pathway: AgePathway
    maternal_active: bool
    active_pathways: tuple[Pathway, ...]
    vitals: EffectiveVitals
    not_measured: tuple[str, ...]
    symptoms: tuple[str, ...]
    danger_signs: dict[str, DangerSignAnswer]
    danger_signs_yes: tuple[str, ...]
    danger_signs_not_sure: tuple[str, ...]
    stage: Literal["A", "B"]
    phrase_hits: tuple[dict[str, Any], ...]
    ml_result: dict[str, Any] | None


@dataclass(frozen=True)
class ValidationResult:
    effective_vitals: EffectiveVitals
    hard_blocks: tuple[dict[str, str], ...]
    confirm_prompts: tuple[dict[str, str], ...]
    invalid_fields: tuple[str, ...]


@dataclass(frozen=True)
class News2Evaluation:
    breakdown: dict[str, int]
    total_score: int
    any_score_3: bool


@dataclass(frozen=True)
class LayerEvaluation:
    level: TriageLevel
    reasons: tuple[dict[str, Any], ...]
    flags: tuple[str, ...]
    fired_rule_ids: tuple[str, ...]
