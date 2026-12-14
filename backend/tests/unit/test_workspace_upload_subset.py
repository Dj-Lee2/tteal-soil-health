"""Uploads analyse whatever recognised indicators the researcher provides (1 or more)."""

from __future__ import annotations

import pytest

from soil_health.domain.workspace_upload import WorkspaceUploadError, parse_workspace_upload


def _varied(row: int, column: int) -> float:
    return ((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 10 + column + 0.25


def _csv(headers: list[str], rows: int = 40) -> bytes:
    body = [",".join(headers)]
    for row in range(rows):
        cells = [
            "밭" if header == "토지이용" else str(_varied(row, index))
            for index, header in enumerate(headers)
        ]
        body.append(",".join(cells))
    return "\n".join(body).encode("utf-8")


def test_single_indicator_upload_is_accepted() -> None:
    parsed = parse_workspace_upload(_csv(["토지이용", "유기물"]), filename="one.csv")
    assert parsed.indicator_keys == ("organic_matter",)
    assert all(len(row) == 1 for row in parsed.values)


def test_subset_keeps_the_researcher_column_order() -> None:
    content = _csv(["토지이용", "공극률", "pH", "용적밀도"])
    parsed = parse_workspace_upload(content, filename="sub.csv")
    assert parsed.indicator_keys == ("porosity", "ph", "bulk_density")


def test_no_recognised_indicator_is_rejected() -> None:
    with pytest.raises(WorkspaceUploadError) as caught:
        parse_workspace_upload(_csv(["토지이용", "알수없음"]), filename="none.csv")
    assert caught.value.code == "no_indicators"
