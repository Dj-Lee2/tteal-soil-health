// 결과 내보내기 표(CSV). 화면에 보이는 값과 같은 계산을 그대로 쓴다 — 새 계산 없음.
import { gridToCsv } from './shi-frameworks'
import { curveName, effectiveCurve, gradeLabelOf, scoreMatrix, type ShiFields, type ShiResult, type ShiSettings } from './shi-recompute'
import { directionLabel, domainLabel } from './shi-provisional'
import { componentLabel, type PcaResult } from './mds-analysis'

const fixed = (value: number, digits: number) => (Number.isFinite(value) ? value.toFixed(digits) : '')

/**
 * 포장별 결과: 분석 행 번호·권역·SHI·등급 + 고른 지표의 점수(0~100). 행 순서는 분석 자료 순서(빈 값으로 뺀 행 제외).
 * 원자료 식별자는 자료에 없으므로 넣지 않는다.
 */
export function fieldResultCsv(data: ShiFields, settings: ShiSettings, result: ShiResult): string {
  const included = data.indicators.flatMap((indicator, index) => (settings.included[index] ? [{ indicator, index }] : []))
  const scores = scoreMatrix(data, settings)
  const headers = ['분석 행', '권역', 'SHI', '등급', ...included.map(({ indicator }) => `${indicator.displayName} 점수`)]
  const rows = result.indices.map((value, field) => [
    String(field + 1),
    data.regions[field] ?? '',
    fixed(value, 2),
    gradeLabelOf(value, result.gradeCuts),
    ...included.map(({ index }) => fixed(scores[field][index] * 100, 1)),
  ])
  return gridToCsv(headers, rows)
}

/** 지표별 결과: 영역·방향·점수 함수·가중치·평균 점수(고른 지표만 가중치가 있다). */
export function indicatorResultCsv(settings: ShiSettings, result: ShiResult, data?: ShiFields): string {
  let weightIndex = 0
  const headers = ['지표', '영역', '방향', '고름', '점수 함수', '가중치(%)', '평균 점수']
  const rows = result.indicators.map((indicator, index) => {
    const weight = indicator.included ? result.weights[weightIndex++] : NaN
    return [
      indicator.displayName,
      domainLabel(indicator.domain),
      directionLabel(indicator.direction),
      indicator.included ? '예' : '',
      // 화면(3 점수화 카드)과 같이 영문 꼬리는 뺀다
      indicator.key === 'bulk_density' && data?.indicators[index]?.textureGroups && settings.basis[index] === 'literature'
        ? `${curveName(indicator.direction, effectiveCurve(settings, index), settings.aiccFits?.[index], true).replace(/ · (more-is-better|less-is-better|optimum-range)$/, '')} · USDA NRCS 토성별`
        : curveName(indicator.direction, effectiveCurve(settings, index), settings.aiccFits?.[index], settings.basis[index] === 'literature').replace(/ · (more-is-better|less-is-better|optimum-range)$/, ''),
      settings.integration === 'additive' ? fixed(weight * 100, 2) : '',
      fixed(indicator.meanScore * 100, 1),
    ]
  })
  return gridToCsv(headers, rows)
}

/** PCA 적재량 표: 지표 × 유지 성분 적재량 + 공통성 + 대표 여부(화면 표와 같은 값). */
export function pcaLoadingsCsv(names: readonly string[], pca: PcaResult): string {
  const axes = Array.from({ length: pca.retained }, (_, k) => componentLabel(pca.rotation, k))
  const headers = ['지표', ...axes, '공통성', 'Norm', '대표']
  const rows = names.map((name, j) => {
    const pick = pca.selected.find((selected) => selected.index === j)
    return [
      name,
      ...axes.map((_, k) => fixed(pca.componentLoadings[j][k], 4)),
      fixed(pca.norms[j] ** 2, 4),
      fixed(pca.norms[j], 4),
      pick ? axes[pick.component] : '',
    ]
  })
  rows.push(['고유값', ...axes.map((_, k) => fixed(pca.eigenvalues[k], 4)), '', '', ''])
  rows.push(['설명분산(%)', ...axes.map((_, k) => fixed(pca.varianceRatio[k] * 100, 2)), '', '', ''])
  return gridToCsv(headers, rows)
}
