import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[3]


def _load_script(name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_attach_texture_preserves_only_public_fields_and_recomputes_reference(
    tmp_path: Path,
) -> None:
    attach = _load_script("attach_texture")
    payload = json.loads((ROOT / "frontend/public/shi-fields-v0.1.json").read_text())
    private = [
        {"texture": "Loamy Sand" if index % 2 else "SANDY LOAM", "clay": 10, "sand": 65, "silt": 25}
        for index in range(len(payload["raw_values"]))
    ]
    output = attach.attach(payload, private)
    assert len(output["textures"]) == 814
    assert set(output["textures"][0]) == {"texture", "clay"}
    assert output["textures"][1]["texture"] == "loamy_sand"
    assert output["source_sha256"] == payload["source_sha256"]
    assert output["content_sha256"] != payload["content_sha256"]
    bulk = next(item for item in output["indicators"] if item["key"] == "bulk_density")
    assert bulk["default_basis"] == "literature"
    assert bulk["literature_spec"] == {
        "lower": 1.4,
        "upper": 1.8,
        "optLow": 1.4,
        "optHigh": 1.8,
    }  # 대표 사양토, 행별 기준은 textures
    assert output["reference_default"]["shi_mean"] > payload["reference_default"]["shi_mean"]


def test_paddy_cohort_grouped_scores_and_korean_names() -> None:
    attach = _load_script("attach_texture")
    payload = json.loads((ROOT / "frontend/public/shi-fields-paddy-v0.1.json").read_text())
    rows = [
        {"texture": "사양토" if i < 35 else "미사질식양토", "clay": 20, "sand": 50, "silt": 30}
        for i in range(len(payload["raw_values"]))
    ]
    output = attach.attach(payload, rows, "paddy")
    bulk = next(ind for ind in output["indicators"] if ind["key"] == "bulk_density")
    assert bulk["default_basis"] == "cohort"
    assert bulk["literature_spec"]["lower"] == 1.4
    assert "밭작물 기준, 논 적용 주의" in bulk["literature_note"]
    assert output["textures"][0] == {"texture": "sandy_loam", "clay": 20.0}
    assert output["textures"][-1]["texture"] == "silty_clay_loam"
    assert set(output["textures"][0]) == {"texture", "clay"}
    assert output["source_sha256"] == payload["source_sha256"]
    # 독립적인 분포 경계로 행별 기본 결과를 다시 확인한다.
    from dataclasses import replace

    engine = _load_script("rebase_literature_reference")
    specs = engine._engine_specs(output)
    keys = [ind["key"] for ind in output["indicators"]]
    idx = keys.index("bulk_density")
    values = [row[idx] for row in output["raw_values"]]
    coarse = attach._group_bounds(values, output["textures"])["coarse"]
    fine = attach._group_bounds(values, output["textures"])["fine"]
    from soil_mds.evaluation import compute_index

    indices = []
    for i, row in enumerate(output["raw_values"]):
        bounds = coarse if i < 35 else fine
        row_specs = list(specs)
        row_specs[idx] = replace(specs[idx], lower=bounds[0], upper=bounds[1])
        indices.append(compute_index(dict(zip(keys, row, strict=True)), row_specs).index_0_100)
    assert output["reference_default"]["shi_mean"] == round(sum(indices) / len(indices), 2)


def test_small_texture_group_uses_entire_distribution() -> None:
    attach = _load_script("attach_texture")
    values = list(map(float, range(40)))
    textures = [{"texture": "sand" if i == 0 else "loam", "clay": 5} for i in range(40)]
    assert (
        attach._group_bounds(values, textures)["coarse"]
        == attach._group_bounds(values, textures)["fine"]
    )
    assert (
        attach._group_bounds(values, textures)["medium"]
        != attach._group_bounds(values, textures)["fine"]
    )


def test_texture_only_csv_can_rebuild_and_clay_requires_its_percentage(tmp_path: Path) -> None:
    attach = _load_script("attach_texture")
    fields = _load_script("build_shi_fields")

    keys = list(fields.OBSERVED_INDICATOR_CATALOG)
    csv = tmp_path / "measured.csv"
    csv.write_text(
        ",".join([*keys, "texture"])
        + "\n"
        + ",".join([*(["1"] * len(keys)), "Sandy Loam"])
        + "\n"
        + ",".join([*([""] * len(keys)), "Clay"])
        + "\n",
        encoding="utf-8",
    )
    assert fields._read_texture_rows(csv) == [{"texture": "Sandy Loam", "clay": None}]
    payload = json.loads((ROOT / "frontend/public/shi-fields-v0.1.json").read_text())
    rows = [{"texture": "Sandy Loam"} for _ in payload["raw_values"]]
    output = attach.attach(payload, rows)
    assert output["textures"][0] == {"texture": "sandy_loam", "clay": None}
    rows[0] = {"texture": "Clay"}
    with pytest.raises(ValueError, match="점토율"):
        attach.attach(payload, rows)
