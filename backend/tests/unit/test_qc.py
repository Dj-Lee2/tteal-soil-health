from soil_health.domain.csv_contract import parse_wide_csv
from soil_health.domain.mapping import ColumnRole, MappingColumn
from soil_health.domain.qc import evaluate_qc


def mappings() -> tuple[MappingColumn, ...]:
    return (
        MappingColumn("row_id", ColumnRole.ROW_ID),
        MappingColumn("sample_id", ColumnRole.SAMPLE_ID),
        MappingColumn("site_id", ColumnRole.SITE_ID),
        MappingColumn(
            "bulk_density_g_cm3",
            ColumnRole.INDICATOR,
            indicator_id="bulk_density_g_cm3",
            unit="g/cm3",
            method_code="synthetic_fixture_method",
        ),
        MappingColumn(
            "soil_ph_h2o",
            ColumnRole.INDICATOR,
            indicator_id="soil_ph_h2o",
            unit="1",
            method_code="synthetic_fixture_method",
        ),
    )


def test_qc_reports_duplicate_parse_and_constant_errors() -> None:
    parsed = parse_wide_csv(
        b"row_id,sample_id,site_id,bulk_density_g_cm3,soil_ph_h2o\n"
        b"r1,s1,a,1.1,6.0\n"
        b"r2,s1,b,1.1,not-a-number\n",
        filename="errors.csv",
    )

    evaluation = evaluate_qc(parsed, mappings())
    codes = {finding.code for finding in evaluation.errors}

    assert {"identifier_duplicate", "indicator_constant", "indicator_parse_failed"} <= codes


def test_qc_warning_ids_are_deterministic_for_correlation_and_group_imbalance() -> None:
    parsed = parse_wide_csv(
        b"row_id,sample_id,site_id,bulk_density_g_cm3,soil_ph_h2o\n"
        b"r1,s1,a,1.1,5.4\n"
        b"r2,s2,a,1.2,5.8\n"
        b"r3,s3,a,1.3,6.2\n"
        b"r4,s4,b,1.4,6.6\n",
        filename="warnings.csv",
    )

    first = evaluate_qc(parsed, mappings())
    second = evaluate_qc(parsed, mappings())
    warning_codes = {finding.code for finding in first.warnings}

    assert {"high_correlation_review", "group_imbalance_review"} <= warning_codes
    assert [finding.id for finding in first.warnings] == [finding.id for finding in second.warnings]
