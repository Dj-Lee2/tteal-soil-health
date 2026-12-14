"""Grounded literature Q&A backed by the public evidence corpus.

The endpoint answers questions using ONLY the shipped evidence library + SHI method as
context, so it cannot invent facts outside the corpus. It is rate-limited (per-IP hourly +
global daily) to bound cost/abuse on the public site, and is mounted only when an API key
is configured.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from soil_health.api.errors import ApiError
from soil_health.config import Settings

router = APIRouter(prefix="/api/v1/qa", tags=["literature q&a"])

_OPENAI_URL = "https://api.openai.com/v1/chat/completions"

# 외부 요청은 https만 연다. 기본 urlopen과 달리 file:// 같은 다른 방식은 처리하지 않는다.
_HTTPS_OPENER = urllib.request.OpenerDirector()
for _handler in (
    urllib.request.HTTPSHandler,
    urllib.request.HTTPDefaultErrorHandler,
    urllib.request.HTTPRedirectHandler,
    urllib.request.HTTPErrorProcessor,
    urllib.request.UnknownHandler,
):
    _HTTPS_OPENER.add_handler(_handler())
_SYSTEM_PROMPT = (
    "당신은 '유기농 밭 토양건강성 평가모형' 웹서비스의 문헌 근거 도우미입니다. "
    "아래 CORPUS(문헌 근거·지표 점수 기준·SHI 산정 방법)에 있는 내용만으로 한국어로 "
    "간결히 답하세요. CORPUS에 없는 내용은 지어내지 말고 '자료에 없습니다'라고 답하세요. "
    "문헌을 인용할 때는 저자·연도로 표기하세요. 의학적·법적 단정은 하지 않습니다.\n\nCORPUS:\n"
)


class QaRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Annotated[str, Field(min_length=2, max_length=500)]


class QaResponse(BaseModel):
    answer: str
    model: str


@dataclass
class QaRuntime:
    api_key: str
    model: str
    corpus: str
    per_ip_hourly_limit: int
    global_daily_limit: int
    _ip_hits: dict[str, list[float]] = field(default_factory=dict)
    _day_epoch: int = 0
    _day_count: int = 0

    def check_rate_limit(self, client_ip: str, now: float) -> None:
        day = int(now // 86400)
        if day != self._day_epoch:
            self._day_epoch = day
            self._day_count = 0
            self._ip_hits.clear()
        if self._day_count >= self.global_daily_limit:
            raise ApiError(
                429, "qa_daily_limit", "오늘 질문 한도를 초과했습니다. 내일 다시 시도해 주세요."
            )
        cutoff = now - 3600.0
        hits = [t for t in self._ip_hits.get(client_ip, []) if t > cutoff]
        if len(hits) >= self.per_ip_hourly_limit:
            raise ApiError(429, "qa_rate_limit", "잠시 후 다시 질문해 주세요.")
        hits.append(now)
        self._ip_hits[client_ip] = hits
        self._day_count += 1


def _summarize_corpus(spa_dist_dir: Path) -> str:
    parts: list[str] = []
    evidence = spa_dist_dir / "evidence-library-v0.1.json"
    if evidence.is_file():
        data = json.loads(evidence.read_text(encoding="utf-8"))
        parts.append("[문헌 출처]")
        for src in data.get("sources", []):
            ident = src.get("identifier", {})
            parts.append(
                f"- {src.get('authors')} ({src.get('year')}). {src.get('title')}. "
                f"{src.get('venue')}. {ident.get('kind')}:{ident.get('value')}. "
                f"검증={src.get('verification')}. {src.get('role')}"
            )
        parts.append("\n[근거 패시지]")
        for chunk in data.get("chunks", []):
            parts.append(f"- ({chunk.get('claim_type')}) {chunk.get('text')}")
        parts.append("\n[지표별 점수 기준]")
        for ind in data.get("indicators", []):
            cand = ind.get("scoring_candidate", {})
            parts.append(
                f"- {ind.get('display_name')}({ind.get('domain')}): 방향={cand.get('direction')}, "
                f"기준값={cand.get('threshold_candidate')} {cand.get('unit') or ''}, "
                f"비고={cand.get('note') or ''}"
            )
    shi = spa_dist_dir / "shi-provisional-v0.1.json"
    if shi.is_file():
        data = json.loads(shi.read_text(encoding="utf-8"))
        method = data.get("method", {})
        overall = data.get("overall", {}).get("shi", {})
        parts.append("\n[SHI 산정 방법]")
        parts.append(
            f"- 점수: {method.get('scoring')}; 가중: {method.get('weighting')}; "
            f"통합: {method.get('integration')}."
        )
        parts.append(f"- 기준: {data.get('disclaimer')}")
        fields = data.get("cohort", {}).get("complete_case_fields")
        parts.append(
            f"- 전체 SHI 평균 {overall.get('mean')}/100 (중앙값 {overall.get('median')}, "
            f"범위 {overall.get('min')}~{overall.get('max')}), 포장 {fields}개."
        )
        parts.append(
            "- 권역 평균: "
            + ", ".join(
                f"{r.get('region')} {r.get('shi', {}).get('mean')}"
                for r in data.get("regional", [])
            )
        )
    return "\n".join(parts)


def build_qa_runtime(settings: Settings) -> QaRuntime | None:
    if not settings.qa_enabled or settings.openai_api_key is None or settings.spa_dist_dir is None:
        return None
    corpus = _summarize_corpus(settings.spa_dist_dir)
    if not corpus:
        return None
    return QaRuntime(
        api_key=settings.openai_api_key,
        model=settings.llm_model,
        corpus=corpus,
        per_ip_hourly_limit=settings.qa_per_ip_hourly_limit,
        global_daily_limit=settings.qa_global_daily_limit,
    )


@router.post("", response_model=QaResponse)
def ask(payload: QaRequest, request: Request) -> QaResponse:
    runtime: QaRuntime | None = getattr(request.app.state, "qa_runtime", None)
    if runtime is None:
        raise ApiError(503, "qa_unavailable", "문헌 Q&A가 구성되지 않았습니다.")
    client_ip = request.client.host if request.client else "unknown"
    runtime.check_rate_limit(client_ip, time.time())

    body = json.dumps(
        {
            "model": runtime.model,
            "messages": [
                {"role": "system", "content": _SYSTEM_PROMPT + runtime.corpus},
                {"role": "user", "content": payload.question},
            ],
            "temperature": 0,
            "max_tokens": 600,
        }
    ).encode("utf-8")
    http_request = urllib.request.Request(
        _OPENAI_URL,
        data=body,
        headers={
            "Authorization": f"Bearer {runtime.api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    upstream_failed = "답변 생성에 실패했습니다. 잠시 후 다시 시도해 주세요."
    try:
        with _HTTPS_OPENER.open(http_request, timeout=30) as response:
            data = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise ApiError(502, "qa_upstream", upstream_failed) from exc
    try:
        answer = str(data["choices"][0]["message"]["content"]).strip()
    except (KeyError, IndexError, TypeError) as exc:
        raise ApiError(502, "qa_upstream", "답변 형식을 해석하지 못했습니다.") from exc
    return QaResponse(answer=answer, model=runtime.model)
