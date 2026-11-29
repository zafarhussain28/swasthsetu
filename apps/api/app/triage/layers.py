"""Pure Stage A triage layer evaluators (T-032)."""

from __future__ import annotations

from typing import Any

from app.triage.ast_eval import AstContext, evaluate_ast
from app.triage.models import (
    EffectiveVitals,
    LayerEvaluation,
    News2Evaluation,
    NormalizedTriageInput,
    TriageLayer,
    TriageLevel,
    ValidationResult,
    max_level,
)

_ORDERED_VITAL_FIELDS = ("pulse", "sbp", "dbp", "spo2", "temp_dc", "resp_rate", "consciousness")


def _score_integer_bands(value: int | None, bands: list[dict[str, Any]], field: str) -> int:
    if value is None:
        return 0
    for band in bands:
        b_min = band["min"]
        b_max = band["max"]
        if (b_min is None or value >= b_min) and (b_max is None or value <= b_max):
            return int(band["points"])
    raise ValueError(f"NEWS2 band gap for '{field}' at value={value}")


def compute_news2_tables(vitals: EffectiveVitals, rules: dict[str, Any]) -> News2Evaluation:
    """Score measured vitals against RCP NEWS2 Scale 1 bands from rules config."""
    tables = rules["news2"]["tables"]
    resp_rate = _score_integer_bands(vitals.resp_rate, tables["resp_rate"], "resp_rate")
    spo2 = _score_integer_bands(vitals.spo2, tables["spo2"], "spo2")
    o2 = next(
        (
            int(entry["points"])
            for entry in tables["on_supplemental_o2"]
            if entry["value"] == vitals.on_supplemental_o2
        ),
        0,
    )
    sbp = _score_integer_bands(vitals.sbp, tables["sbp"], "sbp")
    pulse = _score_integer_bands(vitals.pulse, tables["pulse"], "pulse")
    consciousness = 0
    if vitals.consciousness is not None:
        consciousness = next(
            (
                int(entry["points"])
                for entry in tables["consciousness"]
                if vitals.consciousness in entry["values"]
            ),
            0,
        )
    temp_dc = _score_integer_bands(vitals.temp_dc, tables["temp_dc"], "temp_dc")

    breakdown = {
        "consciousness": consciousness,
        "on_supplemental_o2": o2,
        "pulse": pulse,
        "resp_rate": resp_rate,
        "sbp": sbp,
        "spo2": spo2,
        "temp_dc": temp_dc,
    }
    total_score = sum(breakdown.values())
    any_score_3 = any(pts == 3 for pts in breakdown.values())
    return News2Evaluation(breakdown=breakdown, total_score=total_score, any_score_3=any_score_3)


def _resolve_explain_params(
    param_names: list[str], vitals: EffectiveVitals
) -> dict[str, str | int]:
    params: dict[str, str | int] = {}
    for name in param_names:
        if name.startswith("vitals."):
            short = name[len("vitals.") :]
            val = getattr(vitals, short, None)
            if val is not None:
                params[short] = val
    return params


def evaluate_hard_rules(
    normalized: NormalizedTriageInput,
    validated: ValidationResult,
    news2_eval: News2Evaluation,
    rules: dict[str, Any],
) -> LayerEvaluation:
    """Evaluate active danger signs and AST hard/compound/atypical rules."""
    level: TriageLevel = "GREEN"
    reasons: list[dict[str, Any]] = []
    fired_ids: list[str] = []
    active_set = set(normalized.active_pathways)
    ctx = AstContext(
        normalized=normalized,
        effective_vitals=validated.effective_vitals,
        any_news2_score_3=news2_eval.any_score_3,
    )

    for sign in rules["danger_signs"]:
        if not sign["active"]:
            continue
        if not any(p in active_set for p in sign["pathways"]):
            continue
        if normalized.danger_signs.get(sign["id"]) != "yes":
            continue
        sign_lvl: TriageLevel = sign["level"]
        level = max_level(level, sign_lvl)
        fired_ids.append(sign["id"])
        reasons.append(
            {
                "rule_id": sign["id"],
                "reason_key": sign["reason_key"],
                "level": sign_lvl,
                "layer": "danger_sign",
                "params": {},
            }
        )

    for rule in rules["rules"]:
        if not rule["active"]:
            continue
        if not any(p in active_set for p in rule["pathways"]):
            continue
        if not evaluate_ast(rule["condition"], ctx):
            continue
        layer: TriageLayer = "atypical" if rule["category"] == "atypical" else "hard_rule"
        rule_lvl: TriageLevel = rule["level"]
        level = max_level(level, rule_lvl)
        fired_ids.append(rule["id"])
        reasons.append(
            {
                "rule_id": rule["id"],
                "reason_key": rule["reason_key"],
                "level": rule_lvl,
                "layer": layer,
                "params": _resolve_explain_params(
                    rule["explain_params"], validated.effective_vitals
                ),
            }
        )

    return LayerEvaluation(
        level=level,
        reasons=tuple(reasons),
        flags=(),
        fired_rule_ids=tuple(fired_ids),
    )


def evaluate_pathway_score(
    normalized: NormalizedTriageInput,
    news2_eval: News2Evaluation,
    rules: dict[str, Any],
) -> tuple[LayerEvaluation, int | None, dict[str, int] | None]:
    """Evaluate adult NEWS2 aggregate or older_child interim single-3 check."""
    level: TriageLevel = "GREEN"
    reasons: list[dict[str, Any]] = []
    flags: list[str] = []
    fired_ids: list[str] = []
    active_set = set(normalized.active_pathways)

    if "adult" in active_set:
        mapping = rules["news2"]["aggregate_mapping"]
        total = news2_eval.total_score
        if total >= mapping["red_min_score"]:
            level = max_level(level, "RED")
            fired_ids.append("news2_ge_7")
            reasons.append(
                {
                    "rule_id": "news2_ge_7",
                    "reason_key": mapping["red_reason_key"],
                    "level": "RED",
                    "layer": "pathway",
                    "params": {"news2_score": total},
                }
            )
        elif mapping["yellow_same_day_min"] <= total <= mapping["yellow_same_day_max"]:
            level = max_level(level, "YELLOW")
            flags.append(mapping["yellow_same_day_flag"])
            fired_ids.append("news2_5_6")
            reasons.append(
                {
                    "rule_id": "news2_5_6",
                    "reason_key": mapping["yellow_same_day_reason_key"],
                    "level": "YELLOW",
                    "layer": "pathway",
                    "params": {"news2_score": total},
                }
            )
        if news2_eval.any_score_3:
            s3_lvl: TriageLevel = mapping["single_param_min_level"]
            level = max_level(level, s3_lvl)
            fired_ids.append("news2_single_param_3")
            reasons.append(
                {
                    "rule_id": "news2_single_param_3",
                    "reason_key": mapping["single_param_reason_key"],
                    "level": s3_lvl,
                    "layer": "pathway",
                    "params": {},
                }
            )
        return (
            LayerEvaluation(
                level=level,
                reasons=tuple(reasons),
                flags=tuple(flags),
                fired_rule_ids=tuple(fired_ids),
            ),
            total,
            news2_eval.breakdown,
        )

    if "older_child" in active_set and news2_eval.any_score_3:
        min_lvl: TriageLevel = rules["older_child_policy"]["single3_min_level"]
        level = max_level(level, min_lvl)
        fired_ids.append("older_child_single3_yellow")
        reasons.append(
            {
                "rule_id": "older_child_single3_yellow",
                "reason_key": rules["older_child_policy"]["single3_reason_key"],
                "level": min_lvl,
                "layer": "pathway",
                "params": {},
            }
        )

    return (
        LayerEvaluation(
            level=level,
            reasons=tuple(reasons),
            flags=tuple(flags),
            fired_rule_ids=tuple(fired_ids),
        ),
        None,
        None,
    )


def evaluate_missing_data(
    normalized: NormalizedTriageInput,
    validated: ValidationResult,
    news2_eval: News2Evaluation,
    rules: dict[str, Any],
) -> LayerEvaluation:
    """Evaluate invalid hard-blocks, missing required/critical vitals, and 'not_sure' answers."""
    level: TriageLevel = "GREEN"
    reasons: list[dict[str, Any]] = []
    flags: list[str] = []
    fired_ids: list[str] = []
    active_set = set(normalized.active_pathways)
    md = rules["missing_data"]

    required_vitals: set[str] = set()
    critical_vitals: set[str] = set()
    for pathway in normalized.active_pathways:
        spec = rules["required_vitals_by_pathway"][pathway]
        required_vitals.update(spec["required_vitals"])
        critical_vitals.update(spec["critical_vitals"])

    invalid_set = set(validated.invalid_fields)
    miss_lvl: TriageLevel = md["missing_required_vital_level"]
    for block in validated.hard_blocks:
        rule_id = f"invalid_vital_{block['field']}"
        level = max_level(level, miss_lvl)
        fired_ids.append(rule_id)
        reasons.append(
            {
                "rule_id": rule_id,
                "reason_key": block["reason_key"],
                "level": miss_lvl,
                "layer": "validation",
                "params": {"field": block["field"]},
            }
        )

    for field in _ORDERED_VITAL_FIELDS:
        if field not in required_vitals:
            continue
        if getattr(validated.effective_vitals, field) is None and field not in invalid_set:
            rule_id = f"missing_required_{field}"
            level = max_level(level, miss_lvl)
            fired_ids.append(rule_id)
            reasons.append(
                {
                    "rule_id": rule_id,
                    "reason_key": md["missing_required_vital_reason_key"],
                    "level": miss_lvl,
                    "layer": "missing_data",
                    "params": {"field": field},
                }
            )

    missing_critical_count = sum(
        1
        for field in _ORDERED_VITAL_FIELDS
        if field in critical_vitals and getattr(validated.effective_vitals, field) is None
    )
    has_complaint = bool(
        normalized.symptoms or normalized.danger_signs_yes or normalized.danger_signs_not_sure
    )
    if missing_critical_count >= md["multiple_critical_missing_min_count"] and has_complaint:
        multi_lvl: TriageLevel = md["multiple_critical_missing_level"]
        level = max_level(level, multi_lvl)
        flags.append(md["multiple_critical_missing_flag"])
        fired_ids.append("multiple_critical_vitals_missing")
        reasons.append(
            {
                "rule_id": "multiple_critical_vitals_missing",
                "reason_key": md["multiple_critical_missing_reason_key"],
                "level": multi_lvl,
                "layer": "missing_data",
                "params": {"count": missing_critical_count},
            }
        )

    ctx = AstContext(
        normalized=normalized,
        effective_vitals=validated.effective_vitals,
        any_news2_score_3=news2_eval.any_score_3,
    )
    for sign in rules["danger_signs"]:
        if not sign["active"]:
            continue
        if not any(p in active_set for p in sign["pathways"]):
            continue
        if normalized.danger_signs.get(sign["id"]) != "not_sure":
            continue

        flags.append(f"{md['not_sure_re_ask_flag_prefix']}{sign['id']}")
        linked_cond = sign["linked_vital_condition"]
        linked_abnormal = (
            sign["level"] == "RED"
            and linked_cond is not None
            and evaluate_ast(linked_cond, ctx)
        )
        if linked_abnormal:
            esc_lvl: TriageLevel = md["not_sure_escalate_level"]
            rule_id = f"not_sure_escalated_{sign['id']}"
            level = max_level(level, esc_lvl)
            fired_ids.append(rule_id)
            reasons.append(
                {
                    "rule_id": rule_id,
                    "reason_key": md["not_sure_escalated_reason_key"],
                    "level": esc_lvl,
                    "layer": "missing_data",
                    "params": {"danger_sign": sign["id"]},
                }
            )
        else:
            def_lvl: TriageLevel = md["not_sure_default_level"]
            rule_id = f"not_sure_{sign['id']}"
            level = max_level(level, def_lvl)
            fired_ids.append(rule_id)
            reasons.append(
                {
                    "rule_id": rule_id,
                    "reason_key": md["not_sure_default_reason_key"],
                    "level": def_lvl,
                    "layer": "missing_data",
                    "params": {"danger_sign": sign["id"]},
                }
            )

    if validated.confirm_prompts:
        confirm_rule = rules["vital_validation"]["confirm_prompt_rule"]
        confirm_lvl: TriageLevel = confirm_rule["min_level"]
        flags.append(confirm_rule["flag"])
        level = max_level(level, confirm_lvl)
        for prompt in validated.confirm_prompts:
            flags.append(f"confirm:{prompt['field']}")
            rule_id = f"confirm_verify_{prompt['field']}"
            fired_ids.append(rule_id)
            reasons.append(
                {
                    "rule_id": rule_id,
                    "reason_key": confirm_rule["reason_key"],
                    "level": confirm_lvl,
                    "layer": "validation",
                    "params": {"field": prompt["field"]},
                }
            )

    return LayerEvaluation(
        level=level,
        reasons=tuple(reasons),
        flags=tuple(flags),
        fired_rule_ids=tuple(fired_ids),
    )
