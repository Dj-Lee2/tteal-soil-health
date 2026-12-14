"""Frozen NIAS upland v1 thresholds and weights (2025-07 complete-case cohort)."""

from __future__ import annotations

from typing import Any

import numpy as np

from .scoring import step_score

MONO: dict[str, tuple[str, tuple[float, ...]]] = {
    "bulk_density": ("less", (1.38, 1.26, 1.14, 1.02, 0.43)),
    "water_stable_aggregates": ("more", (5.8, 10.9, 19.4, 33.1, 51.9)),
    "ec": ("less", (0.92, 0.55, 0.34, 0.21, 0.01)),
    "organic_matter": ("more", (16, 26, 39, 55, 83)),
    "exchangeable_k": ("more", (0.22, 0.35, 0.60, 1.01, 2.91)),
    "cation_exchange_capacity": ("more", (6.5, 8.4, 11.2, 14.0, 19.8)),
    "beta_glucosidase_activity": ("more", (22, 40, 83, 253, 411)),
    "dehydrogenase_activity": ("more", (4, 14, 29, 73, 197)),
}
RANGES: dict[str, dict[int, list[tuple[float, float]]]] = {
    "ph": {
        20: [(4.8, 5.1), (7.5, 7.8)],
        40: [(5.1, 5.8), (7.0, 7.5)],
        60: [(5.8, 5.9)],
        80: [(5.9, 6.0)],
        100: [(6.0, 7.0)],
    },
    "available_phosphorus": {
        20: [(45, 80), (904, 1104)],
        40: [(80, 203), (635, 904)],
        60: [(203, 290), (558, 635)],
        80: [(290, 300), (550, 558)],
        100: [(300, 550)],
    },
}
WEIGHTS = {
    "cation_exchange_capacity": 0.1249,
    "organic_matter": 0.1249,
    "exchangeable_k": 0.1249,
    "ec": 0.1249,
    "dehydrogenase_activity": 0.1249,
    "available_phosphorus": 0.0777,
    "beta_glucosidase_activity": 0.0777,
    "water_stable_aggregates": 0.0777,
    "bulk_density": 0.0712,
    "ph": 0.0712,
}


def evaluate_nias(data: dict[str, Any]) -> np.ndarray:
    """Raw-value row order is preserved; no threshold or weight is fitted on input."""
    keys = [indicator["key"] for indicator in data["indicators"]]
    values = np.asarray(data["raw_values"], dtype=float)
    if any(key not in keys for key in WEIGHTS):
        raise ValueError("NIAS preset requires all ten upland indicators")
    score = np.zeros(len(values), dtype=float)
    for key, weight in WEIGHTS.items():
        col = values[:, keys.index(key)]
        if key in RANGES:
            points = np.array([step_score(float(v), "optimum", ranges=RANGES[key]) for v in col])
        else:
            direction, steps = MONO[key]
            points = np.array([step_score(float(v), direction, steps) for v in col])
        score += weight * points * 100
    return score
