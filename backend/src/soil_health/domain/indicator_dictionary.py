"""Stable indicator dictionary v0.1 used for explicit column mapping."""

from dataclasses import dataclass
from typing import Literal

DICTIONARY_VERSION = "indicator-dictionary-v0.1"


@dataclass(frozen=True, slots=True)
class IndicatorDefinition:
    indicator_id: str
    display_name: str
    domain: Literal["physical", "chemical", "biological"]
    canonical_unit: str
    aliases: tuple[str, ...]
    measurement_method_code: str
    missing_codes: tuple[str, ...]
    direction_candidate: str


INDICATORS: tuple[IndicatorDefinition, ...] = (
    IndicatorDefinition(
        "bulk_density_g_cm3",
        "용적밀도",
        "physical",
        "g/cm3",
        ("bulk_density", "bd"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "lower_candidate",
    ),
    IndicatorDefinition(
        "water_stable_aggregates_pct",
        "내수성입단",
        "physical",
        "%",
        ("water_stable_aggregates", "wsa"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "available_water_pct",
        "유효수분",
        "physical",
        "%",
        ("available_water",),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "soil_ph_h2o",
        "pH",
        "chemical",
        "1",
        ("ph", "pH_H2O"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "optimum_candidate",
    ),
    IndicatorDefinition(
        "organic_matter_g_kg",
        "유기물",
        "chemical",
        "g/kg",
        ("organic_matter", "om"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "total_n_g_kg",
        "총질소",
        "chemical",
        "g/kg",
        ("total_n", "tn"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "available_p_mg_kg",
        "유효인산",
        "chemical",
        "mg/kg",
        ("available_p",),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "optimum_candidate",
    ),
    IndicatorDefinition(
        "cec_cmolc_kg",
        "양이온교환용량",
        "chemical",
        "cmolc/kg",
        ("cec",),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "microbial_biomass_c_mg_kg",
        "미생물체탄소",
        "biological",
        "mg/kg",
        ("microbial_biomass_c", "mbc"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "dehydrogenase_activity",
        "탈수소효소활성",
        "biological",
        "ug TPF/g/day",
        ("dehydrogenase", "dha"),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "beta_glucosidase_activity",
        "β-glucosidase",
        "biological",
        "ug PNP/g/hour",
        ("beta_glucosidase",),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
    IndicatorDefinition(
        "soil_respiration",
        "토양호흡",
        "biological",
        "mg CO2-C/kg/day",
        ("respiration",),
        "synthetic_fixture_method",
        ("", "NA", "N/A"),
        "higher_candidate",
    ),
)

INDICATOR_BY_ID = {indicator.indicator_id: indicator for indicator in INDICATORS}
