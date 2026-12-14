"""Frozen v1 figure-1 steps with EC and texture-specific BD literature linear scores."""

from __future__ import annotations

from typing import Any

import numpy as np

from .nias_preset import MONO, RANGES, WEIGHTS
from .scoring import linear_less_is_better, step_score

# Match frontend soil-texture.ts NRCS full-score and restriction limits.
BD_LIMITS: dict[str, tuple[float, float]] = {
    "sand": (1.6, 1.8),
    "loamy_sand": (1.6, 1.8),
    "sandy_loam": (1.4, 1.8),
    "loam": (1.4, 1.8),
    "sandy_clay_loam": (1.4, 1.75),
    "clay_loam": (1.4, 1.75),
    "silt": (1.4, 1.75),
    "silt_loam": (1.4, 1.75),
    "silty_clay_loam": (1.4, 1.65),
    "sandy_clay": (1.1, 1.58),
    "silty_clay": (1.1, 1.58),
    "clay": (1.1, 1.58),
}


def evaluate_absolute(data: dict[str, Any]) -> np.ndarray:
    """No fitting on input; missing texture falls back to the figure-1 BD step."""
    keys = [indicator["key"] for indicator in data["indicators"]]
    if any(key not in keys for key in WEIGHTS):
        raise ValueError("absolute preset requires all ten upland indicators")
    values = np.asarray(data["raw_values"], dtype=float)
    textures = data.get("textures") or [None] * len(values)
    if len(textures) != len(values):
        raise ValueError("texture row count differs")
    score = np.zeros(len(values), dtype=float)
    for key, weight in WEIGHTS.items():
        col = values[:, keys.index(key)]
        if key == "ec":
            spec = data["indicators"][keys.index(key)]["literature_spec"]
            if not spec or spec["lower"] != 2.0:
                raise ValueError("EC literature threshold must be 2.0 dS/m")
            points = np.array([linear_less_is_better(float(v), spec["lower"], spec["upper"]) for v in col])
        elif key == "bulk_density":
            bd_points: list[float] = []
            for v, texture in zip(col, textures, strict=True):
                name = texture.get("texture") if texture else None
                clay = texture.get("clay") if texture else None
                if name == "clay" and clay is not None and clay > 45:
                    limits = (1.1, 1.47)
                elif name == "clay" and clay is None:
                    limits = None
                else:
                    limits = BD_LIMITS.get(name) if name else None
                bd_points.append(
                    linear_less_is_better(float(v), *limits) if limits else step_score(float(v), *MONO[key])
                )
            points = np.asarray(bd_points)
        elif key in RANGES:
            points = np.array([step_score(float(v), "optimum", ranges=RANGES[key]) for v in col])
        else:
            points = np.array([step_score(float(v), *MONO[key]) for v in col])
        score += weight * points * 100
    return score
