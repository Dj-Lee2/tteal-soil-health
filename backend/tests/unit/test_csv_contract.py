import pytest

from soil_health.domain.csv_contract import MAX_UPLOAD_BYTES, CsvContractError, parse_wide_csv


def test_accepts_utf8_comma_wide_csv() -> None:
    parsed = parse_wide_csv(
        b"row_id,sample_id,site_id,bulk_density_g_cm3\nr1,s1,site-a,1.20\n",
        filename="samples.csv",
    )

    assert parsed.headers == (
        "row_id",
        "sample_id",
        "site_id",
        "bulk_density_g_cm3",
    )
    assert parsed.row_count == 1


@pytest.mark.parametrize(
    ("content", "code"),
    [
        (b"row_id;sample_id;value\nr1;s1;1\n", "csv_delimiter_invalid"),
        (b"row_id,sample_id,value\nr1,s1,\xff\n", "csv_encoding_invalid"),
        (b"row_id,sample_id,value\nr1,s1,\x00\n", "csv_nul_invalid"),
        (b"row_id,sample_id,row_id\nr1,s1,r2\n", "csv_header_duplicate"),
        (b"sample_id,value\ns1,1\n", "csv_required_column_missing"),
        (
            b"row_id,sample_id,indicator,value\nr1,s1,soil_ph_h2o,6.5\n",
            "csv_long_format_forbidden",
        ),
    ],
)
def test_rejects_out_of_contract_csv(content: bytes, code: str) -> None:
    with pytest.raises(CsvContractError) as exc_info:
        parse_wide_csv(content, filename="samples.csv")

    assert exc_info.value.code == code


def test_rejects_more_than_five_megabytes() -> None:
    with pytest.raises(CsvContractError) as exc_info:
        parse_wide_csv(b"x" * (MAX_UPLOAD_BYTES + 1), filename="samples.csv")

    assert exc_info.value.code == "file_too_large"
