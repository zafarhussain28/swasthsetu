"""Hypothesis property-based clinical safety invariant tests (T-035)."""

from __future__ import annotations

from typing import Any

from hypothesis import given, settings
from hypothesis import strategies as st

from app.triage.engine import LEVEL_RANK, assert_no_floats, evaluate_triage
from app.triage.layers import (
    compute_news2_tables,
    evaluate_hard_rules,
    evaluate_missing_data,
    evaluate_pathway_score,
)
from app.triage.models import News2Evaluation
from app.triage.normalize import normalize
from app.triage.rules_loader import get_loaded_rules
from app.triage.validate import validate

_CONSCIOUSNESS = ("alert", "new_confusion", "voice", "pain", "unresponsive")
_SYMPTOMS = (
    "fever",
    "cough",
    "chest_pain",
    "severe_headache",
    "vision_change",
    "breathlessness",
    "confusion",
    "epigastric_pain",
    "nausea",
    "fatigue",
    "drowsy",
)
_DANGER_SIGNS = (
    "chest_pain",
    "severe_breathing_difficulty",
    "seizure",
    "snakebite",
    "fever_gt_3_days",
    "maternal_vaginal_bleeding",
    "maternal_severe_hypertension",
    "child_unable_to_drink_breastfeed",
    "neonate_not_feeding",
)


@st.composite
def _triage_inputs_strategy(draw: st.DrawFn) -> dict[str, Any]:
    bucket = draw(st.integers(min_value=0, max_value=3))
    age: dict[str, int]
    if bucket == 0:
        age = {"age_days": draw(st.integers(min_value=0, max_value=28))}
    elif bucket == 1:
        age = {"age_months": draw(st.integers(min_value=1, max_value=59))}
    elif bucket == 2:
        age = {"age_years": draw(st.integers(min_value=5, max_value=15))}
    else:
        age = {"age_years": draw(st.integers(min_value=16, max_value=90))}

    sex = draw(st.sampled_from(["M", "F", "O", "U"]))
    is_pregnant = sex == "F" and bucket >= 2 and draw(st.booleans())
    postpartum = (
        draw(st.one_of(st.none(), st.integers(min_value=0, max_value=10)))
        if (sex == "F" and bucket >= 2 and not is_pregnant)
        else None
    )

    vitals = {
        "pulse": draw(st.one_of(st.none(), st.integers(min_value=20, max_value=240))),
        "sbp": draw(st.one_of(st.none(), st.integers(min_value=45, max_value=260))),
        "dbp": draw(st.one_of(st.none(), st.integers(min_value=25, max_value=180))),
        "spo2": draw(st.one_of(st.none(), st.integers(min_value=55, max_value=100))),
        "temp_dc": draw(st.one_of(st.none(), st.integers(min_value=310, max_value=440))),
        "resp_rate": draw(st.one_of(st.none(), st.integers(min_value=5, max_value=95))),
        "consciousness": draw(st.one_of(st.none(), st.sampled_from(_CONSCIOUSNESS))),
        "on_supplemental_o2": draw(st.booleans()),
    }

    symptoms = draw(st.lists(st.sampled_from(_SYMPTOMS), max_size=4, unique=True))
    ds_keys = draw(st.lists(st.sampled_from(_DANGER_SIGNS), max_size=3, unique=True))
    ds = {k: draw(st.sampled_from(["yes", "no", "not_sure"])) for k in ds_keys}

    return {
        **age,
        "sex": sex,
        "is_pregnant": is_pregnant,
        "postpartum_weeks": postpartum,
        "known_conditions": ["diabetes"] if draw(st.booleans()) else [],
        "vitals": vitals,
        "symptoms": symptoms,
        "danger_signs": ds,
    }


@settings(max_examples=250, deadline=None)
@given(
    inputs=_triage_inputs_strategy(),
    ml_level=st.sampled_from(["GREEN", "YELLOW", "RED"]),
    phrase_level=st.one_of(st.none(), st.sampled_from(["GREEN", "YELLOW", "RED"])),
    extra_ds=st.sampled_from(_DANGER_SIGNS),
    extra_sym=st.sampled_from(_SYMPTOMS),
)
def test_python_monotonicity_and_stage_b_invariants(
    inputs: dict[str, Any],
    ml_level: str,
    phrase_level: str | None,
    extra_ds: str,
    extra_sym: str,
) -> None:
    loaded = get_loaded_rules()
    rules = loaded.rules
    norm = normalize(inputs, rules)
    val = validate(norm, rules)
    active = set(norm.active_pathways)
    n2 = (
        compute_news2_tables(val.effective_vitals, rules)
        if ("adult" in active or "maternal" in active or "older_child" in active)
        else News2Evaluation(breakdown={}, total_score=0, any_score_3=False)
    )

    hard = evaluate_hard_rules(norm, val, n2, rules)
    pathway, _, _ = evaluate_pathway_score(norm, n2, rules)
    missing = evaluate_missing_data(norm, val, n2, rules)
    stage_a = evaluate_triage(inputs, loaded)
    assert_no_floats(stage_a)

    # 1. Fusion layer monotonicity
    assert LEVEL_RANK[stage_a["level"]] >= LEVEL_RANK[hard.level]
    assert LEVEL_RANK[stage_a["level"]] >= LEVEL_RANK[pathway.level]
    assert LEVEL_RANK[stage_a["level"]] >= LEVEL_RANK[missing.level]

    # 2. Stage B >= Stage A
    stage_b_in = {
        **inputs,
        "stage": "B",
        "phrase_hits": (
            [{"danger_sign_id": "chest_pain", "level_hint": phrase_level}]
            if phrase_level is not None
            else []
        ),
        "ml_result": {"level_hint": ml_level, "probability": 50},
    }
    stage_b = evaluate_triage(stage_b_in, loaded)
    assert LEVEL_RANK[stage_b["level"]] >= LEVEL_RANK[stage_a["level"]]

    # 3. Adding positive danger sign never lowers severity
    with_ds = evaluate_triage(
        {**inputs, "danger_signs": {**inputs["danger_signs"], extra_ds: "yes"}},
        loaded,
    )
    assert LEVEL_RANK[with_ds["level"]] >= LEVEL_RANK[stage_a["level"]]

    # 4. Adding a symptom never lowers severity
    with_sym = evaluate_triage(
        {**inputs, "symptoms": [*inputs["symptoms"], extra_sym]},
        loaded,
    )
    assert LEVEL_RANK[with_sym["level"]] >= LEVEL_RANK[stage_a["level"]]
