import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_PCA_OPTIONS, SCREEN_DEFAULT_PCA_OPTIONS } from '../observed/mds-analysis'
import { loadPcaOptions, loadScreenPcaOptions, savePcaOptions } from '../observed/pca-options-storage'
import type { MdsSelectionProvenance } from '../observed/mds-selection'

const KEY = 'soil.mds.pca-options.test.v1'

describe('PCA 설정 저장', () => {
  afterEach(() => window.localStorage.clear())

  it('저장값이 없는 새 프로젝트는 화면 기본(병렬분석)으로 시작한다', () => {
    expect(SCREEN_DEFAULT_PCA_OPTIONS.retention).toBe('parallel')
    expect(DEFAULT_PCA_OPTIONS.retention).toBe('kaiser')
    expect(loadPcaOptions(KEY, 21, 6, SCREEN_DEFAULT_PCA_OPTIONS)).toEqual({ ...SCREEN_DEFAULT_PCA_OPTIONS, manualComponents: 6 })
    // 기본값을 따로 주지 않으면 예전과 같은 Kaiser
    expect(loadPcaOptions(KEY, 21, 6).retention).toBe('kaiser')
  })

  it('예전에 저장한 설정은 화면 기본이 바뀌어도 그대로 읽힌다', () => {
    savePcaOptions(KEY, { ...DEFAULT_PCA_OPTIONS, retention: 'kaiser', manualComponents: 4 })
    expect(loadPcaOptions(KEY, 21, 6, SCREEN_DEFAULT_PCA_OPTIONS)).toMatchObject({ retention: 'kaiser', manualComponents: 4 })
    // 성분 유지 칸이 없는 아주 예전 저장값은 그때 기준(Kaiser)으로 읽는다
    window.localStorage.setItem(KEY, JSON.stringify({ corr: 'spearman', selection: 'andrews' }))
    expect(loadPcaOptions(KEY, 21, 6, SCREEN_DEFAULT_PCA_OPTIONS)).toMatchObject({ corr: 'spearman', selection: 'andrews', retention: 'kaiser', rotation: 'none' })
    window.localStorage.setItem(KEY, '{broken')
    expect(loadPcaOptions(KEY, 21, 6, SCREEN_DEFAULT_PCA_OPTIONS).retention).toBe('parallel')
  })

  it('설정 칸이 저장되지 않은 예전 프로젝트는 지금 적용된 선발의 설정을 이어 쓴다', () => {
    const base = {
      schemaVersion: 'mds-selection-provenance-v1' as const, artifactSha256: 'a', sourceSha256: 's',
      inputMode: 'raw' as const, preprocessing: [],
    }
    const pca: MdsSelectionProvenance = {
      ...base, methodKey: 'pca',
      pca: {
        corr: 'spearman', retention: 'kaiser', manualComponents: 6, retainedComponents: 6, selection: 'andrews',
        loadingThreshold: 0.5, redundancyR: 0.7, selectedComponents: [], varianceRatios: [],
      },
    }
    // 노드 흐름에서만 적용해 설정 칸이 없는 프로젝트: 적용 기록(Kaiser)대로
    expect(loadScreenPcaOptions(KEY, 21, 6, pca)).toEqual({
      ...DEFAULT_PCA_OPTIONS, corr: 'spearman', retention: 'kaiser', selection: 'andrews', manualComponents: 6,
    })
    // 설정이 빠진 방법 비교 기록은 그때 기본(Kaiser)
    expect(loadScreenPcaOptions(KEY, 21, 6, { ...base, methodKey: 'consensus', consensus: { minMethods: 2, methods: [] } }).retention).toBe('kaiser')
    // 다른 방법으로 선발했거나 기록이 없으면 새 프로젝트처럼 병렬분석
    expect(loadScreenPcaOptions(KEY, 21, 6, { ...base, methodKey: 'eo' }).retention).toBe('parallel')
    expect(loadScreenPcaOptions(KEY, 21, 6, null).retention).toBe('parallel')
    // 직접 지정 성분 수가 지금 자료에 맞지 않으면 기본 성분 수
    expect(loadScreenPcaOptions(KEY, 4, 3, { ...pca, pca: { ...pca.pca, retention: 'manual', manualComponents: 9 } }).manualComponents).toBe(3)
    // 저장값이 있으면 기록보다 저장값
    savePcaOptions(KEY, { ...SCREEN_DEFAULT_PCA_OPTIONS, manualComponents: 4 })
    expect(loadScreenPcaOptions(KEY, 21, 6, pca).retention).toBe('parallel')
  })
})
