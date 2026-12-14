"""공개 model-design-framework 아티팩트 ↔ 빌더 정적 테이블 정합 가드.

`scripts/build_observed_evaluation_snapshot.py`는 사설 storage에만 쓰고, 공개본
`frontend/public/model-design-framework-v0.1.json`은 그 출력의 verbatim 복사다.
사설 입력에서 파생되는 값은 `generated_at_utc`와 `base_snapshot.source_sha256` 2개뿐이라
그 둘을 공개본에서 되받으면 나머지 전부를 저장소 안에서 재구성해 비교할 수 있다.
빌더 테이블과 공개본을 손으로 병행 수정하다 어긋나면(2026-08-05 인용 수정 때의 표류 위험)
이 시험이 게이트에서 실패한다. 절차: docs/specs/observed-evaluation-framework-v0.1.md §3.
"""

import json
from pathlib import Path
from typing import Any

from scripts.build_observed_evaluation_snapshot import build_framework

ROOT = Path(__file__).resolve().parents[3]
PUBLIC_ARTIFACT = ROOT / "frontend" / "public" / "model-design-framework-v0.1.json"


def published_payload() -> tuple[str, dict[str, Any]]:
    raw = PUBLIC_ARTIFACT.read_text(encoding="utf-8")
    payload = json.loads(raw)
    assert isinstance(payload, dict)
    return raw, payload


def rebuild_from_repo_tables(published: dict[str, Any]) -> dict[str, Any]:
    base = published["base_snapshot"]
    snapshot_stub = {
        "schema_version": "observed-upland-site-snapshot-v0.1",
        "generated_at_utc": published["generated_at_utc"],
        "source": {"source_sha256": base["source_sha256"]},
        "cohort": {"candidate_indicators": base["candidate_indicator_count"]},
    }
    return build_framework(snapshot_stub).model_dump(mode="json")


def test_public_artifact_matches_builder_tables() -> None:
    _, published = published_payload()

    expected = rebuild_from_repo_tables(published)

    assert expected == published


def test_public_artifact_keeps_builder_canonical_format() -> None:
    raw, published = published_payload()

    expected = rebuild_from_repo_tables(published)
    canonical = json.dumps(expected, ensure_ascii=False, indent=2, sort_keys=True) + "\n"

    assert raw == canonical
