import { useCallback, useEffect, useState } from 'react'
import { SegmentedControl } from '../ui'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import { usableClusters } from './shi-frameworks'
import './ci-unit.css'

/** 신뢰구간 재표집 단위: 시군 묶음(같은 시군 포장을 통째로) 또는 포장 하나씩. */
export type CiUnit = 'cluster' | 'field'

const STORAGE_KEY = 'soil.ciUnit.v1'
export const CI_UNIT_LABEL: Record<CiUnit, string> = { cluster: '시군 묶음', field: '포장' }

function storedUnit(): CiUnit {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'field' ? 'field' : 'cluster'
  } catch {
    return 'cluster'
  }
}

export interface CiUnitState {
  /** 묶음 번호를 읽기 전에는 false — 그동안 신뢰구간을 그리지 않아 값이 바뀌어 보이지 않게 한다. */
  ready: boolean
  /** 이 자료에 시군 묶음 정보가 있어 단위를 고를 수 있는가(내 자료는 포장 단위만). */
  available: boolean
  unit: CiUnit
  setUnit: (unit: CiUnit) => void
  /** 재표집 함수에 넘길 묶음 번호. 포장 단위면 null. */
  clusters: readonly number[] | null
  clusterCount: number
}

/**
 * 제공 자료는 시군 묶음 번호가 있어 기본을 시군 묶음 재표집으로 둔다(2단계 선발 안정성과 같은 단위).
 * 고른 단위는 이 브라우저에 기억한다. 점수·평균·등급은 바뀌지 않고 신뢰구간 폭만 달라진다.
 */
export function useCiUnit(rowCount: number | null | undefined): CiUnitState {
  const { loadDistribution } = useProjectDataset()
  const [loaded, setLoaded] = useState<{ clusters: number[] | null } | null>(null)
  const [preferred, setPreferred] = useState<CiUnit>(storedUnit)
  useEffect(() => {
    const controller = new AbortController()
    loadDistribution(controller.signal)
      .then((distribution) => { if (!controller.signal.aborted) setLoaded({ clusters: distribution.clusterIndex }) })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ clusters: null }) })
    return () => controller.abort()
  }, [loadDistribution])
  const setUnit = useCallback((unit: CiUnit) => {
    setPreferred(unit)
    try { window.localStorage.setItem(STORAGE_KEY, unit) } catch { /* 저장 못 해도 이번 화면에는 적용한다 */ }
  }, [])
  const ready = loaded !== null && rowCount != null
  const available = ready && usableClusters(loaded.clusters, rowCount)
  const unit: CiUnit = available ? preferred : 'field'
  return {
    ready,
    available,
    unit,
    setUnit,
    clusters: available && unit === 'cluster' ? loaded.clusters : null,
    clusterCount: available && loaded.clusters ? new Set(loaded.clusters).size : 0,
  }
}

/** 신뢰구간 옆에 붙이는 짧은 설명(예: '권역 층화 · 시군 묶음 재표집'). */
export function ciUnitCaption(state: CiUnitState): string {
  return `권역 층화 · ${CI_UNIT_LABEL[state.unit]} 재표집`
}

/** 화면 설명·title에 쓰는 문장. */
export function ciUnitSentence(state: CiUnitState): string {
  return state.unit === 'cluster'
    ? '전체 CI는 권역 안에서만 재표집하고(권역 층화), 재표집은 같은 시군 포장을 한 묶음으로 통째로 뽑습니다. 권역 CI도 그 권역의 시군 묶음을 재표집합니다.'
    : '전체 CI는 권역 안에서만 재표집하고(권역 층화), 권역 CI는 그 권역 포장을 재표집합니다.'
}

export function CiUnitControl({ state }: { state: CiUnitState }) {
  if (!state.available) return null
  return (
    <div className="ci-unit">
      <span className="ci-unit__label">신뢰구간 재표집 단위</span>
      <SegmentedControl
        label="신뢰구간 재표집 단위"
        value={state.unit}
        options={[{ key: 'cluster', label: `시군 묶음(${state.clusterCount}곳)` }, { key: 'field', label: '포장' }]}
        onChange={state.setUnit}
      />
      <p className="ci-unit__note">
        같은 시군의 포장은 서로 닮기 쉬워, 포장 단위로 뽑으면 구간이 좁게 나올 수 있습니다. 평균·등급은 어느 쪽이든 같습니다.
      </p>
    </div>
  )
}
