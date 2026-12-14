// 6 건강성 평가: 저장한 평가체계를 그 체계를 만든 자료 전체에 적용한 결과를 권역·영역·지표별로 묶는다.
// 새 점수 규칙은 없다 — computeShi·scoreMatrix가 내는 값(5 검증·저장과 같은 계산)을 집계만 한다.
import { gridToCsv, regionMeanCis, stratifiedBootstrapMeanCi, type MeanCi } from './shi-frameworks'
import { computeShi, domainScore, gradeLabelOf, scoreMatrix, type IntegrationKey, type ShiFields, type ShiResult, type ShiSettings } from './shi-recompute'
import { domainLabel } from './shi-provisional'
import { presetWeakScore } from './cash-preset'

export const ASSESSMENT_DOMAINS = ['physical', 'chemical', 'biological'] as const
export const HISTOGRAM_BIN = 5

export interface AssessedIndicator {
  index: number
  key: string
  displayName: string
  domain: string
  weight: number // 정규화 가중치(고른 지표 합 1)
}

export interface RegionAssessment {
  region: string
  n: number
  mean: number
  median: number
  ci: MeanCi
  /** 등급별 포장 수(GRADE_LABELS 순서) */
  grades: number[]
  /** 영역별 점수(0–100): 단순가법이면 영역 안 재정규화 가중 평균(권역 SHI 평균 = Σ W_d·D_d), 그 밖에는 균등 평균. 고른 지표가 없으면 null */
  domains: Record<string, number | null>
  /** 권역 평균 점수가 가장 낮은 고른 지표(낮은 순, 최대 2개) */
  weakest: { displayName: string; score: number }[]
  /** 고른 지표 순서 = matrix 행; 비율의 분모는 해당 권역의 유효 점수 포장 수. */
  indicatorDetails: { meanScore: number; rawMedian: number; lowRatio: number }[]
}

export interface DatasetAssessment {
  result: ShiResult
  overallCi: MeanCi
  regions: RegionAssessment[]
  indicators: AssessedIndicator[]
  /** 지표(고른 것) × 권역 평균 점수(0–100). 열 순서는 regions와 같다 */
  matrix: number[][]
  /** 지표별 전체 평균 점수(0–100) */
  overallScores: number[]
  /** 전체 영역별 점수(0–100) */
  overallDomains: Record<string, number | null>
  /** 영역 가중 W_d(그 영역 지표 가중치 합, 전체 1) */
  domainWeights: Record<string, number | null>
  /** 단순가법이라 SHI가 영역 점수로 정확히 분해되는지 */
  decomposable: boolean
  /** SHI 히스토그램: HISTOGRAM_BIN점 간격 포장 수(0–5, 5–10, … 95–100) */
  histogram: number[]
}

const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : NaN)

function median(values: readonly number[]): number {
  if (!values.length) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function weakIndicators(scores: readonly number[], cuts: readonly number[]): number[] {
  const ordered = scores.map((score, index) => ({ score, index })).filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score || a.index - b.index)
  const low = ordered.filter(({ score }) => score < cuts[1])
  return (low.length ? low : ordered.slice(0, 3)).map(({ index }) => index)
}

function domainScores(indicators: readonly AssessedIndicator[], scores: readonly number[], integration: IntegrationKey): Record<string, number | null> {
  const items = indicators.map((ind, k) => ({ domain: ind.domain, score: scores[k], weight: ind.weight }))
  return Object.fromEntries(ASSESSMENT_DOMAINS.map((domain) => [domain, domainScore(items, domain, integration).score]))
}

/** clusters: 행마다 시군 같은 묶음 번호. 주면 신뢰구간을 묶음 단위 재표집으로 낸다(점수·평균은 그대로). */
export function assessDataset(data: ShiFields, settings: ShiSettings, resamples = 1000, clusters?: readonly number[] | null): DatasetAssessment {
  const result = computeShi(data, settings)
  const labels = result.grades.map((grade) => grade.label)
  const scores = scoreMatrix(data, settings)
  const regionCis = regionMeanCis(result, data.regions, resamples, clusters)
  // result.weights는 고른 지표 순서의 정규화 가중치(computeShi가 실제로 쓴 값)
  const picked = data.indicators.flatMap((ind, index) => (settings.included[index] ? [{ ind, index }] : []))
  const indicators: AssessedIndicator[] = picked.map(({ ind, index }, k) => ({ index, key: ind.key, displayName: ind.displayName, domain: ind.domain, weight: result.weights[k] ?? 0 }))
  const integration = settings.integration

  // 권역 순서: SHI 평균 높은 순(4 가중·통합과 같음)
  const order = result.regional.map((r) => r.region)
  const fieldsByRegion = new Map<string, number[]>(order.map((region) => [region, []]))
  data.regions.forEach((region, f) => {
    if (f < result.indices.length) fieldsByRegion.get(region)?.push(f)
  })

  const matrix = indicators.map(() => order.map(() => NaN))
  const regions: RegionAssessment[] = order.map((region, col) => {
    const fields = fieldsByRegion.get(region) ?? []
    const values = fields.map((f) => result.indices[f])
    const grades = labels.map(() => 0)
    values.forEach((v) => { grades[labels.indexOf(gradeLabelOf(v, result.gradeCuts, settings))] += 1 })
    const indicatorScores = indicators.map((ind, k) => {
      const value = mean(fields.map((f) => scores[f][ind.index])) * 100
      matrix[k][col] = value
      return value
    })
    const indicatorDetails = indicators.map((ind, k) => {
      const scored = fields.map((f) => scores[f]?.[ind.index] * 100).filter(Number.isFinite)
      const raw = fields.map((f) => data.rawValues[f]?.[ind.index]).filter(Number.isFinite)
      return {
        meanScore: indicatorScores[k],
        rawMedian: median(raw),
        lowRatio: scored.length ? scored.filter((score) => settings.preset ? presetWeakScore(score, settings) : score < result.gradeCuts[1]).length / scored.length : NaN,
      }
    })
    const weakest = indicators
      .map((ind, k) => ({ displayName: ind.displayName, score: indicatorScores[k] }))
      .filter((item) => Number.isFinite(item.score))
      .sort((a, b) => a.score - b.score)
      .filter((item) => !settings.preset || presetWeakScore(item.score, settings))
      .slice(0, settings.preset ? undefined : 2)
    return {
      region,
      n: values.length,
      mean: mean(values),
      median: median(values),
      ci: regionCis.get(region)!,
      grades,
      domains: domainScores(indicators, indicatorScores, integration),
      weakest,
      indicatorDetails,
    }
  })

  const overallScores = indicators.map((ind) => mean(scores.map((row) => row[ind.index])) * 100)
  const histogram = new Array<number>(100 / HISTOGRAM_BIN).fill(0)
  result.indices.forEach((v) => {
    histogram[Math.min(histogram.length - 1, Math.max(0, Math.floor(v / HISTOGRAM_BIN)))] += 1
  })

  return {
    result,
    // 전체 CI는 권역(층) 안에서 재표집한다(11-13).
    overallCi: stratifiedBootstrapMeanCi(result.indices, data.regions.slice(0, result.indices.length), resamples, 1, clusters),
    regions,
    indicators,
    matrix,
    overallScores,
    overallDomains: domainScores(indicators, overallScores, integration),
    domainWeights: Object.fromEntries(ASSESSMENT_DOMAINS.map((domain) => [domain, domainScore(indicators.map((ind) => ({ domain: ind.domain, score: 0, weight: ind.weight })), domain, integration).weight])),
    decomposable: integration === 'additive',
    histogram,
  }
}

const fixed = (value: number | null, digits: number) => (value !== null && Number.isFinite(value) ? value.toFixed(digits) : '')

/** 권역별 결과표 CSV — 화면 표와 같은 값. */
export function regionAssessmentCsv(assessment: DatasetAssessment, ciUnitLabel?: string): string {
  const headers = [
    '권역', '포장 수', 'SHI 평균', '95% CI 하한', '95% CI 상한', ...(ciUnitLabel ? ['CI 재표집 단위'] : []), 'SHI 중앙값',
    ...assessment.result.grades.map((grade) => `${grade.label}(포장)`),
    ...ASSESSMENT_DOMAINS.map((domain) => `${domainLabel(domain)} 점수`),
    '점수 낮은 지표',
  ]
  const rows = assessment.regions.map((r) => [
    r.region, String(r.n), fixed(r.mean, 2), fixed(r.ci.lo, 2), fixed(r.ci.hi, 2), ...(ciUnitLabel ? [ciUnitLabel] : []), fixed(r.median, 2),
    ...r.grades.map(String),
    ...ASSESSMENT_DOMAINS.map((domain) => fixed(r.domains[domain], 1)),
    r.weakest.map((w) => `${w.displayName} ${w.score.toFixed(0)}`).join(' · '),
  ])
  return gridToCsv(headers, rows)
}

/** 지표 × 권역 평균 점수 CSV(0–100). */
export function indicatorRegionCsv(assessment: DatasetAssessment): string {
  const headers = ['지표', '영역', '전체', ...assessment.regions.map((r) => r.region)]
  const rows = assessment.indicators.map((ind, k) => [
    ind.displayName, domainLabel(ind.domain), fixed(assessment.overallScores[k], 1),
    ...assessment.matrix[k].map((v) => fixed(v, 1)),
  ])
  return gridToCsv(headers, rows)
}
