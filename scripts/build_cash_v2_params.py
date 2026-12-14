#!/usr/bin/env python3
"""Freeze the CASH v2 CND parameters from the public upland artifact (밭 814 complete cases).

For the six distribution-scored NIAS indicators this computes, per texture group
(coarse/medium/fine, the CASH texture grouping in ``soil-texture.ts``) and for the whole
cohort (global):

  - n, mean, sample SD (ddof=1)
  - adjusted Fisher-Pearson skewness G1 = sqrt(n(n-1))/(n-2) * m3/m2^1.5
  - log flag: G1 > 1 selects a log-normal CND for that indicator and group
  - mean and sample SD of ln(x) over the positive values (zeros/negatives excluded)

A texture group with fewer than 30 fields copies the global parameters (``fallback``).
The numbers are frozen as literals in ``frontend/src/observed/cash-preset.ts`` and
``analysis_engine/src/soil_mds/evaluation/cash_preset.py``; they are never refitted on
uploaded data.

Usage (repository root):
  env -u PYTHONPATH uv run --project analysis_engine python scripts/build_cash_v2_params.py
      prints the TS and Python literal tables
  ... scripts/build_cash_v2_params.py --check
      fails if the committed Python literals differ from a fresh computation
  ... scripts/build_cash_v2_params.py --fixture
      also writes the TS parity fixture from the Python engine
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from itertools import product
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))

from soil_mds.evaluation.cash_preset import (  # noqa: E402
    CASH_CND_KEYS,
    CASH_PARAMS,
    MIN_GROUP_N,
    TEXTURE_GROUPS,
    evaluate_cash,
    texture_group,
)
from soil_mds.evaluation.scoring import normal_cdf  # noqa: E402

ARTIFACT = ROOT / "frontend/public/shi-fields-v0.1.json"
FIXTURE = ROOT / "frontend/src/test/fixtures/cash-engine-v2.json"
SKEW_LOG_THRESHOLD = 1.0


def _stats(values: np.ndarray) -> dict[str, Any]:
    n = len(values)
    mean = float(np.mean(values))
    sd = float(np.std(values, ddof=1))
    centered = values - mean
    m2 = float(np.mean(centered**2))
    m3 = float(np.mean(centered**3))
    skew = math.sqrt(n * (n - 1)) / (n - 2) * m3 / m2**1.5
    positive = values[values > 0]
    logs = np.log(positive)
    return {
        "n": n,
        "mean": mean,
        "sd": sd,
        "skew": skew,
        "log": skew > SKEW_LOG_THRESHOLD and len(positive) > 1,
        "logMean": float(np.mean(logs)),
        "logSd": float(np.std(logs, ddof=1)),
    }


def compute_params(data: dict[str, Any]) -> dict[str, dict[str, dict[str, Any]]]:
    keys = [indicator["key"] for indicator in data["indicators"]]
    values = np.asarray(data["raw_values"], dtype=float)
    groups = [texture_group(entry) for entry in data["textures"]]
    params: dict[str, dict[str, dict[str, Any]]] = {}
    for key in CASH_CND_KEYS:
        column = values[:, keys.index(key)]
        overall = {**_stats(column), "fallback": False}
        table: dict[str, dict[str, Any]] = {}
        for group in TEXTURE_GROUPS:
            subset = column[[g == group for g in groups]]
            if len(subset) < MIN_GROUP_N:
                table[group] = {**overall, "n": int(len(subset)), "fallback": True}
            else:
                table[group] = {**_stats(subset), "fallback": False}
        table["global"] = overall
        params[key] = table
    return params


def _literal(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return repr(value)


def ts_table(params: dict[str, dict[str, dict[str, Any]]]) -> str:
    lines = [
        "export const CASH_PARAMS: Record<CashCndKey, Record<CashGroup, CashCndParams>> = {"
    ]
    for key, table in params.items():
        lines.append(f"  {key}: {{")
        for group, record in table.items():
            body = ", ".join(
                f"{name}: {_literal(value)}" for name, value in record.items()
            )
            lines.append(f"    {group}: {{ {body} }},")
        lines.append("  },")
    lines.append("}")
    return "\n".join(lines)


def py_table(params: dict[str, dict[str, dict[str, Any]]]) -> str:
    lines = ["CASH_PARAMS: dict[str, dict[str, dict[str, Any]]] = {"]
    for key, table in params.items():
        lines.append(f'    "{key}": {{')
        for group, record in table.items():
            body = ", ".join(f'"{name}": {value!r}' for name, value in record.items())
            lines.append(f'        "{group}": {{{body}}},')
        lines.append("    },")
    lines.append("}")
    return "\n".join(lines)


def write_fixture(data: dict[str, Any]) -> None:
    options = {}
    for texture, log, weights in product(
        ("on", "off"), ("on", "off"), ("equal", "fixed")
    ):
        choices = {"texture": texture, "log": log, "weights": weights}
        indices = evaluate_cash(data, choices)
        options[f"texture={texture},log={log},weights={weights}"] = [
            round(float(v), 10) for v in indices
        ]
    grid = [round(-8 + 0.05 * i, 2) for i in range(321)]
    payload = {
        "note": "Generated by scripts/build_cash_v2_params.py --fixture from soil_mds.evaluation.cash_preset",
        "params": CASH_PARAMS,
        "normalCdf": [[z, normal_cdf(z)] for z in grid],
        "indices": options,
    }
    FIXTURE.write_text(json.dumps(payload, ensure_ascii=False) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    data = json.loads(ARTIFACT.read_text())
    params = compute_params(data)
    if args.check or args.fixture:
        if params != CASH_PARAMS:
            raise SystemExit(
                "committed CASH_PARAMS differ from the artifact computation"
            )
        print("CASH_PARAMS match the artifact")
    else:
        print(ts_table(params))
        print()
        print(py_table(params))
    if args.fixture:
        write_fixture(data)
        print(f"wrote {FIXTURE.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
