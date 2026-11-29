"""Pure Python triage fusion engine and canonical JSON output (T-032)."""

from __future__ import annotations

from typing import Any

from app.triage.layers import (
    compute_news2_tables,
    evaluate_hard_rules,
    evaluate_missing_data,
    evaluate_pathway_score,
)
from app.triage.models import (
    LEVEL_RANK,
    TRIAGE_ENGINE_VERSION,
    LayerEvaluation,
    News2Evaluation,
    NormalizedTriageInput,
    TriageLevel,
    UrgencyLevel,
    max_level,
)
from app.triage.normalize import normalize
from app.triage.rules_loader import LoadedTriageRules, canonical_json_str
from app.triage.validate import validate


def assert_no_floats(value: Any, path: str = "$") -> None:
    """Reject any floating-point values anywhere in canonical triage output."""
    if value is None or isinstance(value, bool | str):
        return
    if isinstance(value, float):
        raise ValueError(
            f"Non-integer float disallowed in canonical triage output at {path}: {value}"
        )
    if isinstance(value, int):
        return
    if isinstance(value, list | tuple):
        for idx, item in enumerate(value):
            assert_no_floats(item, f"{path}[{idx}]")
        return
    if isinstance(value, dict):
        for k, v in value.items():
            if v is not None:
                assert_no_floats(v, f"{path}.{k}")
        return
    raise ValueError(f"Unsupported type in canonical triage output at {path}: {type(value)}")


def _level_to_urgency(level: TriageLevel) -> UrgencyLevel:
    if level == "RED":
        return "immediate"
    if level == "YELLOW":
        return "same_day"
    return "none"


def _evaluate_stage_b(normalized: NormalizedTriageInput) -> LayerEvaluation:
    if normalized.stage != "B":
        return LayerEvaluation(level="GREEN", reasons=(), flags=(), fired_rule_ids=())
    level: TriageLevel = "GREEN"
    reasons: list[dict[str, Any]] = []
    fired_ids: list[str] = []

    for hit in normalized.phrase_hits:
        hint: TriageLevel = hit["level_hint"]
        rule_id = f"stage_b_phrase_{hit['danger_sign_id']}"
        level = max_level(level, hint)
        fired_ids.append(rule_id)
        reasons.append(
            {
                "rule_id": rule_id,
                "reason_key": "triage.reason.stage_b_phrase_hit",
                "level": hint,
                "layer": "stage_b",
                "params": {"danger_sign": hit["danger_sign_id"]},
            }
        )

    if normalized.ml_result is not None:
        ml_hint: TriageLevel = normalized.ml_result["level_hint"]
        level = max_level(level, ml_hint)
        fired_ids.append("stage_b_ml_upgrade")
        reasons.append(
            {
                "rule_id": "stage_b_ml_upgrade",
                "reason_key": "triage.reason.stage_b_ml_upgrade",
                "level": ml_hint,
                "layer": "stage_b",
                "params": {},
            }
        )

    return LayerEvaluation(
        level=level,
        reasons=tuple(reasons),
        flags=(),
        fired_rule_ids=tuple(fired_ids),
    )


def _sort_reasons(reasons: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for r in reasons:
        sig = f"{r['rule_id']}|{r['reason_key']}|{canonical_json_str(r['params'])}"
        if sig not in seen:
            seen.add(sig)
            deduped.append(r)

    return sorted(
        deduped,
        key=lambda r: (
            -LEVEL_RANK[r["level"]],
            r["rule_id"],
            r["reason_key"],
            r["layer"],
            canonical_json_str(r["params"]),
        ),
    )


def evaluate_triage(inputs: dict[str, Any], loaded: LoadedTriageRules) -> dict[str, Any]:
    """Run the pure Stage A (+ optional upgrade-only Stage B) triage pipeline."""
    rules = loaded.rules
    normalized = normalize(inputs, rules)
    validated = validate(normalized, rules)
    active_set = set(normalized.active_pathways)

    if "adult" in active_set or "maternal" in active_set or "older_child" in active_set:
        news2_eval = compute_news2_tables(validated.effective_vitals, rules)
    else:
        news2_eval = News2Evaluation(breakdown={}, total_score=0, any_score_3=False)

    hard_eval = evaluate_hard_rules(normalized, validated, news2_eval, rules)
    pathway_eval, news2_score, news2_breakdown = evaluate_pathway_score(
        normalized, news2_eval, rules
    )
    missing_eval = evaluate_missing_data(normalized, validated, news2_eval, rules)
    stage_b_eval = _evaluate_stage_b(normalized)

    final_level: TriageLevel = "GREEN"
    for layer_eval in (hard_eval, pathway_eval, missing_eval, stage_b_eval):
        final_level = max_level(final_level, layer_eval.level)

    all_reasons = _sort_reasons(
        [
            *hard_eval.reasons,
            *pathway_eval.reasons,
            *missing_eval.reasons,
            *stage_b_eval.reasons,
        ]
    )

    fired_rule_ids = sorted(
        {
            *hard_eval.fired_rule_ids,
            *pathway_eval.fired_rule_ids,
            *missing_eval.fired_rule_ids,
            *stage_b_eval.fired_rule_ids,
        }
    )

    flags = sorted(
        {
            *hard_eval.flags,
            *pathway_eval.flags,
            *missing_eval.flags,
            *stage_b_eval.flags,
        }
    )

    return {
        "level": final_level,
        "urgency": _level_to_urgency(final_level),
        "primary_pathway": normalized.primary_pathway,
        "active_pathways": list(normalized.active_pathways),
        "news2_score": news2_score,
        "news2_breakdown": news2_breakdown,
        "any_news2_score_3": news2_eval.any_score_3,
        "fired_rule_ids": fired_rule_ids,
        "reasons": all_reasons,
        "flags": flags,
        "validation": {
            "hard_blocks": sorted(validated.hard_blocks, key=lambda b: b["field"]),
            "confirm_prompts": sorted(validated.confirm_prompts, key=lambda c: c["field"]),
        },
        "engine_version": TRIAGE_ENGINE_VERSION,
        "rules_version": rules["version"],
        "rules_hash": loaded.rules_hash,
        "stage": normalized.stage,
    }


def evaluate_triage_canonical(inputs: dict[str, Any], loaded: LoadedTriageRules) -> str:
    """Return byte-exact canonical JSON output matching TypeScript `evaluateTriageCanonical`."""
    output = evaluate_triage(inputs, loaded)
    assert_no_floats(output)
    return canonical_json_str(output)
