import { ArrowRight, ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { KNOWN_INDICATORS } from '../workspace/catalog'
import { downloadDatasetTemplateXlsx, landUseLabel } from '../workspace/dataset-template'
import { lastProjectStageLabel } from '../workspace/project-entry'
import { useStartFromDataset } from '../workspace/StartFromDataset'
import { useOverlayHistory } from '../components/useOverlayHistory'
import { useWorkspace } from '../workspace/WorkspaceContext'
import distWide from '../assets/guide/dist.webp'
import distNarrow from '../assets/guide/m-dist.webp'
import mdsWide from '../assets/guide/mds.webp'
import mdsNarrow from '../assets/guide/m-mds.webp'
import shiWide from '../assets/guide/shi.webp'
import shiNarrow from '../assets/guide/m-shi.webp'
import regionWide from '../assets/guide/region.webp'
import regionNarrow from '../assets/guide/m-region.webp'
import flowWide from '../assets/guide/flow.webp'
import flowNarrow from '../assets/guide/m-flow.webp'

// 도구 안내(첫 방문 화면, 2026-10-03 연구자 결정 — 시안 A '소개형').
// 처음 온 연구자가 ① 어떤 자료를 다루는지 ② 무엇을 할 수 있는지 ③ 내 자료 없이 어떻게 시작하는지를 바로 알게 한다.
// 순서: 목적 제목 → 두 갈래 시작(제공 자료 / 내 파일) → 실제 화면 미리보기 → 세 흐름(0~6단계 요약) → 다루는 자료 → 지원 범위.
// 지원 범위의 세 구분은 계산 방법 문서의 방법별 상태 표시(사용 가능·탐색용·준비 중, evaluation-presentation.ts)와 맞춘다.
// 고를 수 있어 결과가 나오는 방법은 '탐색용', 결과를 내지 않는 검증은 '준비 중'.
// 미리보기 그림은 운영 화면을 제공 자료(밭 814포장)·기본 설정으로 찍은 것이다(assets/guide, 설정을 바꾸면 값이 달라짐).
// 넓은 화면 그림 1600×1000(16:10, 1440px 화면 본문을 그대로), 휴대폰 그림 716×954(3:4, 390px 화면 2배).
// 노드 흐름을 크게 두고 '밭 자료로 직접 바꿔 보기' 단추를 붙인다 — 밭 제공 자료로 프로젝트를 만들어 노드 흐름을 바로 연다
// (2026-10-03 연구자 결정: 새 메뉴 없이 미리보기 안에서 한 번에). 나머지 넷은 작은 그림, 누르면 크게.

type Status = 'ok' | 'ex' | 'no'

const STATUS_LABEL: Record<Status, string> = { ok: '사용 가능', ex: '탐색용', no: '준비 중' }

function StatusMark({ status }: { status: Status }) {
  return <span className={`guide-status guide-status--${status}`}>{STATUS_LABEL[status]}</span>
}

interface Preview {
  key: string
  tab: string
  hint: string
  status: Status
  caption: string
  alt: string
  wide: string
  narrow: string
}

const PREVIEWS: Preview[] = [
  {
    key: 'flow', tab: '노드 흐름', hint: '0~6단계 설정을 한 화면에서', status: 'ex',
    caption: '노드에서 설정을 바꾸면 그 뒤 노드 결과가 바로 다시 계산됩니다.',
    alt: '노드 흐름 화면: 0 자료 확인부터 5 검증·저장까지 이어진 노드 6개', wide: flowWide, narrow: flowNarrow,
  },
  {
    key: 'dist', tab: '분포·전처리', hint: '지표별 분포와 왜도', status: 'ok',
    caption: '지표마다 분포·왜도를 보고 이상치 처리와 변수 변환을 고릅니다.',
    alt: '1 분포·전처리 화면: 물리성 지표별 히스토그램과 왜도', wide: distWide, narrow: distNarrow,
  },
  {
    key: 'mds', tab: '대표지표 선발', hint: 'PCA-MDS 대표지표 5개', status: 'ex',
    caption: 'PCA-MDS(병렬분석으로 주성분 5개 유지)로 고른 대표지표 5개와 선발 점검, PCA 적합성입니다.',
    alt: '2 대표지표 선발 화면: 양이온교환용량·내수성입단율·치환성 칼슘·유기물·치환성 나트륨 5개, 선발 지표끼리 최대 |r|·VIF, KMO·Bartlett', wide: mdsWide, narrow: mdsNarrow,
  },
  {
    key: 'shi', tab: 'SHI·등급 분포', hint: '814포장 평균 53.8', status: 'ex',
    caption: '814포장의 SHI 평균 53.8(95% 신뢰구간 53.1–54.4)과 등급 분포입니다.',
    alt: '4 가중·통합 화면: 통합·가중 설정과 전체 SHI 평균 53.8, 중앙값 53.9, 등급 분포 막대', wide: shiWide, narrow: shiNarrow,
  },
  {
    key: 'region', tab: '권역 비교', hint: '권역 평균과 95% 신뢰구간', status: 'ex',
    caption: '권역 8곳의 SHI 평균과 95% 신뢰구간(CI)입니다.',
    alt: '권역별 SHI 평균 막대: 경남 59.8부터 전남 51.6까지 8개 권역', wide: regionWide, narrow: regionNarrow,
  },
]

const FLOWS = [
  { title: '자료를 확인합니다', text: '분석에 들어가는 포장과 빠지는 포장을 보고, 지표 분포에 맞춰 변환·이상치 처리를 고릅니다.', stages: '0 자료 확인 · 1 분포·전처리' },
  { title: '지표를 골라 점수로 바꿉니다', text: '상관이 높아 정보가 중복되는 지표를 줄이고, 측정값을 0–100 점수로 변환하는 방향과 기준을 정합니다.', stages: '2 대표지표 선발 · 3 점수화' },
  { title: '묶어서 비교합니다', text: '가중·통합 방법을 바꿔 SHI와 등급 분포를 보고, 평가체계를 검증·저장한 뒤 전체·권역별 건강성을 평가합니다.', stages: '4 가중·통합 · 5 검증·저장 · 6 건강성 평가' },
] as const

const SCOPE: { status: Status; sub: string; items: string[] }[] = [
  {
    status: 'ok',
    sub: '기본 설정으로 바로 쓰는 기능',
    items: [
      '엑셀·CSV 읽기 — 지표명 자동 인식, 중복 지표(|r| ≥ 0.95) 제외 제안',
      '완전사례(결측 없는 포장) 선별, 지표 분포·왜도 확인과 변환·이상치 처리',
      '기본 계산식: 선형 점수 · 균등/영역균형 가중 · 단순가법',
      '평가체계 저장과 나란히 비교',
      '지표별 점수 기준의 근거 문헌, 문헌 안에서만 답하는 질의응답',
    ],
  },
  {
    status: 'ex',
    sub: '방법을 바꿔 보는 비교값 — 확정 기준이 아님',
    items: [
      'PCA-MDS 대표지표 선발과 선발 안정성(제공 자료)',
      '영역층화·상관 네트워크·네트워크 중심성 선발, 전문가 선정 최소자료군(EO-MDS)·직접 고르기',
      '비선형·CND·AICc 자동 점수, 공통성·분산비율 가중, Nemerow·면적법 통합',
      '등급 분포·권역 평균, 민감도 SI·권역 판별력 ε²·전체지표 대비 R²',
      '내 포장 진단 — 내 포장 값을 넣어 점수가 낮은 지표와 관리 검토 방향 보기',
    ],
  },
  {
    status: 'no',
    sub: '아직 결과를 내지 않습니다',
    items: [
      '방법 선택용 그룹 중첩 교차검증(grouped nested CV), 군집 부트스트랩 검증',
      '독립 외부 준거로 하는 타당도 검증',
      '확정 점수·등급·관리 권고 공개, 관리 방식의 효과 판정',
    ],
  },
]

function countByDomain(domain: 'physical' | 'chemical' | 'biological'): number {
  return KNOWN_INDICATORS.filter((indicator) => indicator.domain === domain).length
}


function TryFlowButton({ onTryFlow }: { onTryFlow?: () => void }) {
  if (!onTryFlow) return null
  return (
    <button type="button" className="button button--primary guide-try" onClick={onTryFlow}>
      밭 자료로 직접 바꿔 보기 <ArrowRight size={16} aria-hidden="true" />
    </button>
  )
}

/** 단계 화면 작은 그림(누르면 크게 보기). */
function ShotCard({ preview, onOpen, buttonRef }: { preview: Preview; onOpen: () => void; buttonRef: (node: HTMLButtonElement | null) => void }) {
  return (
    <button ref={buttonRef} type="button" className="guide-shot" onClick={onOpen} aria-label={`${preview.tab} 화면 크게 보기`}>
      <span className="guide-shot__img"><img src={preview.wide} alt="" decoding="async" /></span>
      <span className="guide-shot__title">{preview.tab}<StatusMark status={preview.status} /></span>
      <span className="guide-shot__hint">{preview.hint}</span>
    </button>
  )
}

/** 크게 보기(가운데 창, 휴대폰은 화면 전체). ←→로 넘기고 Esc·뒤판으로 닫는다. 닫은 뒤 초점은 연 쪽(PreviewGallery)이 돌려준다. */
function ShotLightbox({ index, onClose, onMove, onTryFlow }: {
  index: number
  onClose: () => void
  onMove: (delta: number) => void
  onTryFlow?: () => void
}) {
  const preview = PREVIEWS[index]
  const titleId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dismiss = useOverlayHistory(onClose)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); dismiss() }
      else if (event.key === 'ArrowRight') onMove(1)
      else if (event.key === 'ArrowLeft') onMove(-1)
      else if (event.key === 'Tab' && boxRef.current) {
        // 창 안에서만 초점이 돈다
        const focusable = [...boxRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')]
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dismiss, onMove])
  return (
    <div className="dialog-backdrop guide-lightbox" onPointerDown={(event) => { if (event.target === event.currentTarget) dismiss() }}>
      <div ref={boxRef} className="guide-lightbox__box" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="guide-lightbox__head">
          <h3 id={titleId}>{preview.tab}</h3>
          <StatusMark status={preview.status} />
          <span className="guide-lightbox__count">{index + 1} / {PREVIEWS.length}</span>
          <button ref={closeRef} type="button" className="button button--quiet guide-lightbox__icon" aria-label="닫기" onClick={() => dismiss()}><X size={20} aria-hidden="true" /></button>
        </div>
        <picture className="guide-lightbox__img">
          <source media="(max-width: 640px)" srcSet={preview.narrow} />
          <img src={preview.wide} alt={preview.alt} />
        </picture>
        <div className="guide-lightbox__foot">
          <p>{preview.caption}</p>
          {preview.key === 'flow' ? <TryFlowButton onTryFlow={onTryFlow} /> : null}
          <span className="guide-lightbox__nav">
            <button type="button" className="button button--secondary guide-lightbox__icon" aria-label="이전 화면" onClick={() => onMove(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>
            <button type="button" className="button button--secondary guide-lightbox__icon" aria-label="다음 화면" onClick={() => onMove(1)}><ChevronRight size={20} aria-hidden="true" /></button>
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * 무엇이 계산되나요(2026-10-03 연구자 시안 C): 노드 흐름을 왼쪽에 크게 + '밭 자료로 직접 바꿔 보기', 나머지 단계 화면 넷은
 * 오른쪽 2×2 작은 그림(누르면 크게). 넓은 화면에서 다섯 화면이 한 화면 높이 안에 들어온다(가로 탭 큰 카드는 너무 커서 바꿈).
 */
function PreviewGallery({ onTryFlow }: { onTryFlow?: () => void }) {
  const [open, setOpen] = useState<number | null>(null)
  // 닫으면 처음 누른 그림으로 초점을 돌려준다(누르기로는 단추에 초점이 안 가는 브라우저가 있어 직접 기억한다)
  const openerRef = useRef<HTMLButtonElement | null>(null)
  const openersRef = useRef<Array<HTMLButtonElement | null>>([])
  const openAt = (index: number) => {
    openerRef.current = openersRef.current[index]
    setOpen(index)
  }
  const close = useCallback(() => {
    setOpen(null)
    const opener = openerRef.current
    window.requestAnimationFrame(() => opener?.focus())
  }, [])
  const move = useCallback((delta: number) => setOpen((index) => (index === null ? null : (index + delta + PREVIEWS.length) % PREVIEWS.length)), [])
  const [flow, ...rest] = PREVIEWS
  return (
    <div className="guide-gallery">
      <figure className="guide-gallery__main">
        <button ref={(node) => { openersRef.current[0] = node }} type="button" className="guide-gallery__zoom" onClick={() => openAt(0)} aria-label={`${flow.tab} 화면 크게 보기`}>
          <picture>
            <source media="(max-width: 640px)" srcSet={flow.narrow} />
            <img src={flow.wide} alt={flow.alt} decoding="async" />
          </picture>
        </button>
        <figcaption className="guide-gallery__cap">
          <strong>{flow.tab}</strong>
          <StatusMark status={flow.status} />
          <span>{flow.caption}</span>
          <TryFlowButton onTryFlow={onTryFlow} />
        </figcaption>
      </figure>
      <ul className="guide-gallery__grid" aria-label="단계 화면 미리보기">
        {rest.map((preview, index) => (
          <li key={preview.key}><ShotCard preview={preview} buttonRef={(node) => { openersRef.current[index + 1] = node }} onOpen={() => openAt(index + 1)} /></li>
        ))}
      </ul>
      <p className="guide-note guide-gallery__note">제공 자료·기본 설정으로 계산한 화면입니다.</p>
      {open !== null ? <ShotLightbox index={open} onClose={close} onMove={move} onTryFlow={onTryFlow} /> : null}
    </div>
  )
}

export function GuidePage() {
  const { projects, providedDatasets } = useWorkspace()
  const { start, dialog, error } = useStartFromDataset()
  const latest = projects.reduce<(typeof projects)[number] | null>(
    (best, project) => (!best || project.updatedAt > best.updatedAt ? project : best),
    null,
  )
  const upland = providedDatasets.find((dataset) => dataset.landUse === 'upland')
  const paddy = providedDatasets.find((dataset) => dataset.landUse === 'paddy')
  return (
    <div className="guide">
      {latest ? (
        <p className="guide-resume">
          <span className="guide-resume__label">이어서 하기</span>
          <Link to={`/projects/${latest.id}`}>{latest.name}</Link>
          <span className="guide-resume__where">마지막: {lastProjectStageLabel(latest.id)} · {new Date(latest.updatedAt).toLocaleDateString('ko-KR')}</span>
        </p>
      ) : null}

      <header className="guide-hero">
        <p className="guide-hero__eyebrow">유기농 경지 토양 · 연구자용</p>
        <h1>토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다</h1>
        <p className="guide-hero__lead">
          물리성·화학성·생물성 지표를 포장마다 정리한 자료에서 대표지표를 고르고, 점수·가중·통합 방법을 바꿔 가며
          탐색적 토양건강성 지수(SHI)를 계산합니다.
        </p>
      </header>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <section className="guide-start" aria-label="시작하는 두 가지 길">
        <div className="guide-start__path">
          <h2>제공 자료로 시작 <span className="guide-tag">내 자료 없이</span></h2>
          <p>전국 {upland?.regions ?? 8}개 권역 유기농 포장 자료로 바로 시작합니다.</p>
          <div className="guide-start__actions">
            {[upland, paddy].map((dataset, order) => dataset ? (
              <button
                key={dataset.id}
                type="button"
                className={`button ${order === 0 ? 'button--primary' : 'button--secondary'}`}
                onClick={() => start(dataset.id, dataset.name)}
              >
                {/* 보이는 글자가 접근 이름 안에 들어가게 한다(WCAG 2.5.3, 10-13 UX 점검 U8). */}
                {landUseLabel(dataset.landUse)} · {dataset.completeRows.toLocaleString('ko-KR')}포장
                <span className="sr-only"> — {dataset.name}로 시작</span>
              </button>
            ) : null)}
          </div>
        </div>
        <div className="guide-start__path">
          <h2>내 파일로 시작</h2>
          <p>엑셀·CSV. 측정한 지표만 있어도 됩니다.</p>
          <div className="guide-start__actions">
            <Link className="button button--secondary" to="/new?upload=1">파일 올리기 <ArrowRight size={16} aria-hidden="true" /></Link>
            <span className="guide-start__templates">
              양식 받기
              <button type="button" className="button button--secondary button--sm" aria-label="밭 XLSX 양식 받기" onClick={() => downloadDatasetTemplateXlsx('upland')}><Download size={14} aria-hidden="true" />밭</button>
              <button type="button" className="button button--secondary button--sm" aria-label="논 XLSX 양식 받기" onClick={() => downloadDatasetTemplateXlsx('paddy')}><Download size={14} aria-hidden="true" />논</button>
            </span>
          </div>
        </div>
      </section>
      {dialog}

      <section className="guide-section" aria-labelledby="guide-evaluate-title">
        <h2 id="guide-evaluate-title">평가체계로 평가</h2>
        <p>자료의 포장별 SHI·등급·취약 지표를 계산합니다.</p>
        <Link className="button button--secondary" to="/evaluate">자료 평가하기 <ArrowRight size={16} aria-hidden="true" /></Link>
        <Link className="button button--secondary" to="/projects/observed-upland/diagnosis">내 포장 진단</Link>
      </section>
      <section className="guide-section" aria-labelledby="guide-preview-title">
        <div className="guide-section__head">
          <h2 id="guide-preview-title">계산 결과 미리보기</h2>
        </div>
        <PreviewGallery onTryFlow={upland ? () => start(upland.id, upland.name, 'flow') : undefined} />
      </section>

      <section className="guide-section" aria-labelledby="guide-flow-title">
        <div className="guide-section__head">
          <h2 id="guide-flow-title">평가체계를 만드는 세 흐름</h2>
        </div>
        <ol className="guide-flows">
          {FLOWS.map((flow, order) => (
            <li key={flow.title}>
              <span className="guide-flows__num">흐름 {order + 1}</span>
              <h3>{flow.title}</h3>
              <p>{flow.text}</p>
              <span className="guide-flows__stages">{flow.stages}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="guide-section" aria-labelledby="guide-data-title">
        <div className="guide-section__head">
          <h2 id="guide-data-title">다루는 자료</h2>
        </div>
        <dl className="guide-data">
          <div><dt>분석 단위</dt><dd>한 행 = 독립 포장시료 하나. 결측이 있는 행은 분석에서 제외합니다(완전사례 분석).</dd></div>
          <div><dt>지표</dt><dd>물리성 {countByDomain('physical')} · 화학성 {countByDomain('chemical')} · 생물성 {countByDomain('biological')}종(업로드 시 인식하는 지표, 논 전용 유효규산 포함). 목록에 없는 숫자 열도 지표로 추가할 수 있습니다.</dd></div>
          <div><dt>파일</dt><dd>엑셀(.xlsx)·CSV, 완전사례 10행 이상(30행 이상 권장).</dd></div>
          <div><dt>제공 자료</dt><dd>전국 {upland?.regions ?? 8}개 권역 유기농 포장, 지표 {upland?.indicatorCount}개.</dd></div>
          <div><dt>저장</dt><dd>프로젝트와 설정은 이 브라우저에만 저장됩니다. 브라우저 자료를 지우면 사라지고 다른 기기에서는 보이지 않습니다.</dd></div>
        </dl>
      </section>

      <section className="guide-section" aria-labelledby="guide-scope-title">
        <div className="guide-section__head">
          <h2 id="guide-scope-title">지원 범위</h2>
        </div>
        <div className="guide-scope">
          {SCOPE.map((group) => (
            <div key={group.status}>
              <h3><StatusMark status={group.status} /></h3>
              <p className="guide-scope__sub">{group.sub}</p>
              <ul>{group.items.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          ))}
        </div>
        <p className="guide-bound">
          <Link to="/methods#method-validation">방법별 상태 · 계산 방법</Link>
        </p>
      </section>
    </div>
  )
}
