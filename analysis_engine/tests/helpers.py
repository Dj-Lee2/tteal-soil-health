from __future__ import annotations

import math
from collections.abc import Iterable

from soil_mds import AnalysisDataset, IndicatorDefinition


def make_indicators(ids: Iterable[str] = ("physical_a", "chemical_b", "biological_c")):
    domains = ("physical", "chemical", "biological")
    return tuple(
        IndicatorDefinition(
            indicator_id=indicator_id,
            display_name=indicator_id.replace("_", " ").title(),
            domain=domains[index % len(domains)],
            data_type="number",
            canonical_unit="synthetic_unit",
            aliases=(indicator_id,),
            measurement_method_code="SYNTHETIC_TEST_NOT_MEASURED",
            missing_codes=("", "NA"),
            direction_candidate=None,
            direction_status="unverified_not_used_in_mds",
            definition="Synthetic test-only indicator; not a laboratory measurement.",
            synthetic=True,
        )
        for index, indicator_id in enumerate(ids)
    )


def make_dataset(
    *,
    n_rows: int = 36,
    indicator_ids: tuple[str, ...] = ("physical_a", "chemical_b", "biological_c"),
    rows_override: list[dict[str, object]] | None = None,
) -> AnalysisDataset:
    indicators = make_indicators(indicator_ids)
    rows: list[dict[str, object]] = []
    for index in range(n_rows):
        unit_id = f"site-{index:03d}"
        row: dict[str, object] = {
            "row_id": f"row-{index:03d}",
            "sample_id": f"sample-{index:03d}",
            "site_id": unit_id,
            "analysis_unit_id": unit_id,
            "resampling_unit_id": unit_id,
            "year": 2023 + (index % 2),
            "synthetic": True,
        }
        for column, indicator_id in enumerate(indicator_ids):
            row[indicator_id] = (
                math.sin((index + 1) * (column + 1) * 0.37)
                + math.cos((index + 3) * (column + 2) * 0.19)
                + (index % 9) * (column + 1) * 0.03
            )
        rows.append(row)
    if rows_override is not None:
        rows = rows_override
    return AnalysisDataset(
        dataset_id="synthetic-test-dataset",
        dataset_version="test-v1",
        name="Synthetic test dataset",
        synthetic=True,
        source="Generated in tests; no observed research data.",
        rows=tuple(rows),
        indicators=indicators,
    )
