import type { EvaluationImport, EvaluationImportRow } from '../workspace/csv-import'
import { gridToCsv } from './shi-frameworks'
import { matchManagementOptions } from './management-options'
import { diagnoseDirection } from './diagnosis'
import { confirmedPresetSettings, type BuiltinFramework, type PresetId } from './preset-registry'
import { computeShi, gradeLabelOf, gradeLabels, scoreMatrix, stepBand, hasUsableNrcsTexture, type FieldIndicator, type ShiFields, type ShiSettings } from './shi-recompute'
import { cashScoreLabel, presetWeakScore } from './cash-preset'
import { externalCorrelation, organicYearsAtHarvest, summarizeIndices, withinGroupPercentiles, type ExternalCheck, type IndexSummary } from './validation'

export interface EvaluatedPlot {
  number: number
  name: string | null
  region: string | null
  crop: string | null
  shi: number
  grade: string
  rank: number
  scores: number[]
  weak: string[]
  management: string
  outside: string[]
  details: { indicator: FieldIndicator; score: number; value: number; direction: 'low' | 'high' | 'in_range'; band: string }[]
}
export interface EvaluationReport {
  framework: BuiltinFramework
  settings: ShiSettings
  indicators: FieldIndicator[]
  plots: EvaluatedPlot[]
  excluded: { number: number; name: string | null; missing: string[] }[]
  unitWarnings: { name: string; found: string; expected: string }[]
  outsideWarnings: { name: string; plots: { number: number; name: string | null }[] }[]
  provided: boolean
  summary: IndexSummary
  frequentWeak: { name: string; count: number }[]
  byRegion: { name: string; summary: IndexSummary }[] | null
  byCrop: { name: string; summary: IndexSummary }[] | null
  external: { yield: ExternalCheck | null; years: ExternalCheck | null } | null
  hasNames: boolean
}

export function requiredColumns(input: EvaluationImport, framework: BuiltinFramework, template: ShiFields): string[] {
  return (framework.indicatorKeys ?? []).filter((key) => !input.keys.includes(key)).map((key) => template.indicators.find((i) => i.key === key)?.displayName ?? key)
}

function grouped(plots: EvaluatedPlot[], label: (plot: EvaluatedPlot) => string | null, settings: ShiSettings, crop = false) {
  const counts = new Map<string, number>()
  for (const plot of plots) if (label(plot)) counts.set(label(plot)!, (counts.get(label(plot)!) ?? 0) + 1)
  const groups = new Map<string, EvaluatedPlot[]>()
  for (const plot of plots) {
    const raw = label(plot)
    const name = raw === null ? '미기록' : crop && (counts.get(raw) ?? 0) < 5 ? '기타' : raw
    groups.set(name, [...groups.get(name) ?? [], plot])
  }
  return [...groups].map(([name, rows]) => ({ name, summary: summarizeIndices(rows.map((r) => r.shi), rows.map((r) => r.rank), gradeLabels(settings).length) }))
    .sort((a, b) => b.summary.n - a.summary.n || a.name.localeCompare(b.name))
}

export function evaluateConfirmed(input: EvaluationImport, framework: BuiltinFramework, template: ShiFields, provided = false, currentYear = new Date().getFullYear()): EvaluationReport {
  if (framework.status !== 'confirmed' && framework.status !== 'candidate' || !framework.indicatorKeys || (framework.availability.landUse && framework.availability.landUse !== input.landUse)) throw new Error('이 자료에 사용할 평가체계 후보가 없습니다.')
  const missing = requiredColumns(input, framework, template)
  if (missing.length) throw new Error(`필요한 지표 열 없음: ${missing.join(' · ')}`)
  const keys = framework.indicatorKeys
  const indicators = keys.map((key) => template.indicators.find((ind) => ind.key === key)!)
  const col = keys.map((key) => input.keys.indexOf(key))
  const excluded: EvaluationReport['excluded'] = []
  const valid: EvaluationImportRow[] = []
  for (const row of input.rows) {
    const absent = col.flatMap((c, k) => row.values[c] === null || !Number.isFinite(row.values[c]) ? [`${indicators[k].displayName} (${row.invalidReasons?.[keys[k]] ?? '빈칸'})`] : [])
    if (absent.length) excluded.push({ number: row.number, name: row.name, missing: absent })
    else valid.push(row)
  }
  const fields: ShiFields = { ...template, indicators, fields: valid.length,
    rawValues: valid.map((row) => col.map((c) => row.values[c]!)),
    regions: valid.map((row) => row.region ?? '전체'), regionsCount: new Set(valid.map((row) => row.region ?? '전체')).size,
    textures: valid.map((row) => row.texture), referenceVersion: provided ? template.referenceVersion : 'local-evaluation' }
  const settings = confirmedPresetSettings(framework.id as PresetId, fields)
  const result = valid.length ? computeShi(fields, settings) : null
  const scores = valid.length ? scoreMatrix(fields, settings) : []
  const labels = gradeLabels(settings)
  const plots = valid.map((row, index): EvaluatedPlot => {
    const shi = result!.indices[index]
    const details = indicators.map((indicator, j) => {
      const value = fields.rawValues[index][j]
      const score = scores[index][j] * 100
      const direction = diagnoseDirection((settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && indicator.key === 'exchangeable_k' ? 'more' : indicator.direction, value, settings.specs[j])
      const texture = row.texture
      const band = settings.preset === 'cash-v2'
        ? cashScoreLabel(indicator.key, settings.cashChoices!, texture)
        : settings.preset === 'nias-absolute' && indicator.key === 'ec' ? '문헌 선형 · 2.0 이하 만점'
          : settings.preset === 'nias-absolute' && indicator.key === 'bulk_density' && hasUsableNrcsTexture(texture) ? 'NRCS 토성별 문헌 선형'
            : stepBand(value, indicator.key === 'exchangeable_k' ? 'more' : indicator.direction, settings.specs[j])
      return { indicator, value, score, direction, band }
    })
    const weak = details.filter((d) => presetWeakScore(d.score, settings)).sort((a, b) => a.score - b.score || a.indicator.key.localeCompare(b.indicator.key))
    const management = [...new Set(weak.flatMap((d) => matchManagementOptions(d.indicator.key, d.direction === 'high' ? 'high' : 'low').slice(0, 1).map((option) => option.label)))].slice(0, 3).join(' · ')
    return { number: row.number, name: row.name, region: row.region, crop: row.crop, shi,
      grade: gradeLabelOf(shi, settings.gradeCuts, settings), rank: labels.indexOf(gradeLabelOf(shi, settings.gradeCuts, settings)),
      scores: details.map((d) => d.score), weak: weak.map((d) => d.indicator.displayName), management: management || '연결된 관리 후보 없음',
      outside: provided ? [] : keys.flatMap((key, j) => row.outside?.includes(key) ? [indicators[j].displayName] : []), details }
  })
  const weakCounts = new Map<string, number>()
  for (const plot of plots) for (const name of plot.weak) weakCounts.set(name, (weakCounts.get(name) ?? 0) + 1)
  const years = input.yearColumn ? valid.map((r) => r.certificationYear ?? NaN) : null
  const yieldValues = input.yieldColumn ? valid.map((r) => r.yield ?? NaN) : null
  return { framework, settings, indicators, plots, excluded,
    provided, unitWarnings: provided ? [] : (input.unitWarnings ?? []).filter((warning) => indicators.some((indicator) => indicator.displayName === warning.name)),
    outsideWarnings: provided ? [] : indicators.flatMap((indicator) => {
      const affected = plots.filter((plot) => plot.outside.includes(indicator.displayName)).map(({ number, name }) => ({ number, name }))
      return affected.length ? [{ name: indicator.displayName, plots: affected }] : []
    }),
    summary: summarizeIndices(plots.map((r) => r.shi), plots.map((r) => r.rank), labels.length),
    frequentWeak: [...weakCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 3),
    byRegion: input.regionColumn || provided ? grouped(plots, (plot) => plot.region, settings) : null,
    byCrop: input.cropColumn ? grouped(plots, (plot) => plot.crop, settings, true) : null,
    external: yieldValues || years ? {
      yield: yieldValues ? externalCorrelation(plots.map((p) => p.shi), input.cropColumn ? withinGroupPercentiles(yieldValues, valid.map((r) => r.crop)) : yieldValues) : null,
      years: years ? externalCorrelation(plots.map((p) => p.shi), organicYearsAtHarvest(years, valid.map((r) => r.harvestYear ?? NaN).every(Number.isNaN) ? null : valid.map((r) => r.harvestYear ?? NaN), currentYear)) : null,
    } : null,
    hasNames: !provided && valid.some((row) => row.name !== null) }
}

/** 제공 자료의 행 이름은 내보내지 않는다. CSV는 Excel용 UTF-8 BOM을 포함한다. */
export function evaluationCsv(report: EvaluationReport): string {
  const headers = [...(report.hasNames ? ['포장 이름'] : []), '행 번호', 'SHI', '등급', ...report.indicators.map((i) => `${i.displayName} 점수`), '취약 지표', '평가체계 버전', '평가체계 상태', '확인할 값']
  return '\uFEFF' + gridToCsv(headers, report.plots.map((plot) => [
    ...(report.hasNames ? [plot.name ?? ''] : []), String(plot.number), plot.shi.toFixed(1), plot.grade,
    ...plot.scores.map((score) => score.toFixed(report.settings.preset === 'nias-v1' ? 0 : 1)), plot.weak.join(' · '),
    report.framework.name, report.framework.status === 'candidate' ? '확정 전 후보' : '확정', plot.outside.join(' · '),
  ]))
}
