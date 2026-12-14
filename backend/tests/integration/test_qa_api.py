from __future__ import annotations

import json
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient

from soil_health.config import AppMode, Settings
from soil_health.main import create_app


def _spa_with_corpus(tmp_path: Path) -> Path:
    (tmp_path / "index.html").write_text("<html></html>")
    (tmp_path / "evidence-library-v0.1.json").write_text(
        json.dumps(
            {
                "sources": [
                    {
                        "authors": "Andrews",
                        "year": 2004,
                        "title": "SMAF",
                        "venue": "SSSAJ",
                        "identifier": {"kind": "doi", "value": "10.x"},
                        "verification": "verified",
                        "role": "framework",
                    }
                ],
                "chunks": [{"claim_type": "framework", "text": "SMAF 3단계"}],
                "indicators": [
                    {
                        "display_name": "pH",
                        "domain": "chemical",
                        "scoring_candidate": {
                            "direction": "optimum",
                            "threshold_candidate": "6.0-7.0",
                            "unit": "",
                            "note": "",
                        },
                    }
                ],
            },
            ensure_ascii=False,
        )
    )
    (tmp_path / "shi-provisional-v0.1.json").write_text(
        json.dumps(
            {
                "method": {"scoring": "linear", "weighting": "equal", "integration": "additive"},
                "disclaimer": "문헌 기준",
                "overall": {"shi": {"mean": 50.7, "median": 50.7, "min": 18.5, "max": 78.9}},
                "cohort": {"complete_case_fields": 814},
                "regional": [{"region": "경남", "shi": {"mean": 57.8}}],
            },
            ensure_ascii=False,
        )
    )
    return tmp_path


def _qa_app(tmp_path: Path) -> TestClient:
    settings = Settings(
        mode=AppMode.PUBLIC_DEMO,
        spa_dist_dir=_spa_with_corpus(tmp_path),
        openai_api_key="sk-test",
        qa_per_ip_hourly_limit=2,
    )
    return TestClient(create_app(settings))


@contextmanager
def _mock_openai(answer: str) -> Any:
    class _Resp:
        def __enter__(self) -> _Resp:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def read(self) -> bytes:
            return json.dumps({"choices": [{"message": {"content": answer}}]}).encode("utf-8")

    with patch("soil_health.api.routes.qa._HTTPS_OPENER.open", return_value=_Resp()):
        yield


def test_qa_answers_from_corpus(tmp_path: Path) -> None:
    with _qa_app(tmp_path) as client, _mock_openai("pH 최적범위는 6.0-7.0입니다 (Andrews 2004)."):
        response = client.post("/api/v1/qa", json={"question": "pH 기준이 뭐야?"})
    assert response.status_code == 200
    body = response.json()
    assert "6.0-7.0" in body["answer"]
    assert body["model"] == "gpt-4o-mini"


def test_qa_rate_limit_per_ip(tmp_path: Path) -> None:
    with _qa_app(tmp_path) as client, _mock_openai("answer"):
        assert client.post("/api/v1/qa", json={"question": "q1"}).status_code == 200
        assert client.post("/api/v1/qa", json={"question": "q2"}).status_code == 200
        limited = client.post("/api/v1/qa", json={"question": "q3"})
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "qa_rate_limit"


def test_qa_rejects_overlong_question(tmp_path: Path) -> None:
    with _qa_app(tmp_path) as client:
        response = client.post("/api/v1/qa", json={"question": "가" * 501})
    assert response.status_code == 422


def test_qa_not_mounted_without_key(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<html></html>")
    settings = Settings(mode=AppMode.PUBLIC_DEMO, spa_dist_dir=tmp_path)
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/v1/qa", json={"question": "hi"})
        assert client.get("/health/live").json()["qa_enabled"] is False
    # no key -> the endpoint is not mounted (catch-all rejects the POST)
    assert response.status_code in (404, 405)
