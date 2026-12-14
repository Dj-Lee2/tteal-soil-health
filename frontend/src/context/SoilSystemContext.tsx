import { createContext, useContext, type ReactNode } from 'react'

// 작목 체계(밭/논) — 라우트·데이터 아티팩트·저장 키를 시스템 단위로 나눈다.
// 새 시스템은 여기 메타에 아티팩트를 등록하면 켜진다(데이터가 곧 스위치).

export type SoilSystem = 'upland' | 'paddy'

export interface SoilSystemMeta {
  key: SoilSystem
  /** 분석 설정 저장 범위. 기본 제공 프로젝트는 작목 키, 새 프로젝트는 project id를 사용한다. */
  storageScope: string
  label: string
  base: string
  shiArtifactPath: string
  distributionArtifactPath: string
  /** 공개 모드에서 읽는 관측 스냅샷(집계) 아티팩트 경로 — 시스템별로 분리한다. */
  snapshotArtifactPath: string
  /** 로컬 개발(api) 모드에서만 존재하는 비공개 관측 API 경로. 없으면 항상 공개 아티팩트를 읽는다. */
  apiObservedPath?: string
  /** 관측 스냅샷(QC·무결성·권역 자료) 보유 여부 — 없으면 해당 참고 화면을 메뉴에서 숨긴다. */
  hasSnapshot: boolean
}

export const SOIL_SYSTEMS: Record<SoilSystem, SoilSystemMeta> = {
  upland: {
    key: 'upland',
    storageScope: 'upland',
    label: '밭',
    base: '/projects/observed-upland',
    shiArtifactPath: '/shi-fields-v0.1.json',
    distributionArtifactPath: '/distribution-fields-v0.1.json',
    snapshotArtifactPath: '/observed-snapshot-public-v0.1.json',
    apiObservedPath: '/api/v1/research/observed-upland',
    hasSnapshot: true,
  },
  paddy: {
    key: 'paddy',
    storageScope: 'paddy',
    label: '논',
    base: '/projects/observed-paddy',
    shiArtifactPath: '/shi-fields-paddy-v0.1.json',
    distributionArtifactPath: '/distribution-fields-paddy-v0.1.json',
    // 논은 비공개 API 엔드포인트가 없으므로 어느 모드든 공개 집계 아티팩트를 읽는다.
    snapshotArtifactPath: '/observed-snapshot-paddy-v0.1.json',
    hasSnapshot: true,
  },
}

const SoilSystemContext = createContext<SoilSystemMeta>(SOIL_SYSTEMS.upland)

export function SoilSystemProvider({
  system,
  meta,
  children,
}: {
  system?: SoilSystem
  meta?: SoilSystemMeta
  children: ReactNode
}) {
  return <SoilSystemContext.Provider value={meta ?? SOIL_SYSTEMS[system ?? 'upland']}>{children}</SoilSystemContext.Provider>
}

export function useSoilSystem(): SoilSystemMeta {
  return useContext(SoilSystemContext)
}
