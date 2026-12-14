import type { SoilSystem } from '../context/SoilSystemContext'
import type { TextureRecord } from '../observed/soil-texture'

export type DatasetKind = 'provided' | 'local'

export interface IndicatorCatalogItem {
  key: string
  displayName: string
  aliases: string[]
}

export type IndicatorDomain = 'physical' | 'chemical' | 'biological'
export type IndicatorDirection = 'more' | 'less' | 'optimum'

/** 업로드 자료가 실제로 담은 지표 하나. 사전 지표(catalog)와 연구자가 추가한 지표(custom)를 함께 둔다. */
export interface LocalIndicatorMeta {
  key: string
  displayName: string
  domain: IndicatorDomain
  direction: IndicatorDirection
  source: 'catalog' | 'custom'
}

/** 상관이 매우 높아 MDS·SHI 동시 투입에서 뺀 지표(값은 분포 확인용으로 보관). */
/** 업로드 중복 점검에서 뺀 지표. 거의 같은 짝(|r|)이거나, 여러 지표의 합·조합으로 거의 정해지는 묶음(R²)이다. */
export type LocalIndicatorExclusion =
  | { key: string; pairKey: string; r: number }
  | {
      key: string
      /** 이 지표를 거의 그대로 설명하는 같은 묶음의 다른 지표(예: 점토 → 모래·미사, 합 100). */
      groupKeys: string[]
      /** 나머지 묶음 지표로 이 지표를 설명하는 다중상관 R². */
      r2: number
    }

export interface ProvidedDatasetDefinition {
  id: string
  kind: 'provided'
  name: string
  description: string
  landUse: SoilSystem
  totalRows: number
  completeRows: number
  regions: number
  indicatorCount: number
  sourceSha256: string
  referenceContentSha256: string
  artifacts: {
    snapshot: string
    shi: string
    distribution: string
    evidence: string
  }
}

interface LocalDatasetCore {
  fileName: string
  landUse: SoilSystem
  totalRows: number
  completeRows: number
  excludedRows: number
  exactDuplicateRows: number
  indicatorKeys: string[]
  values: number[][]
  regions: string[]
  regionCount: number
  ignoredColumns: string[]
}

export interface ParsedLocalDataset extends LocalDatasetCore {
  indicators: LocalIndicatorMeta[]
  mdsExcluded: LocalIndicatorExclusion[]
  /** 지표가 아닌 선택적 포장 맥락; 측정값 행 순서와 같다. */
  textures?: (TextureRecord | null)[]
}

interface LocalDatasetRecordBase {
  id: string
  kind: 'local'
  name: string
  createdAt: string
  analysisUnit: 'independent_plot_row'
  sourceSha256: string
  contentSha256: string
  referenceContentSha256: string
}

/** 2026-10 이전: 논·밭 기본 21지표를 모두 담은 자료. 지표 구성은 카탈로그에서 유도한다. */
export interface LocalDatasetRecordV1 extends LocalDatasetCore, LocalDatasetRecordBase {
  schemaVersion: 'local-dataset-v1'
}

/** 연구자가 올린 지표만 담은 자료(1개 이상, 사전 밖 지표 포함 가능). */
export interface LocalDatasetRecordV2 extends ParsedLocalDataset, LocalDatasetRecordBase {
  schemaVersion: 'local-dataset-v2'
}

export interface LocalDatasetRecordV3 extends ParsedLocalDataset, LocalDatasetRecordBase {
  schemaVersion: 'local-dataset-v3'
  /** 연구자가 업로드 시 농촌진흥청 토양분석법과 측정법의 동등성을 확인했는지. */
  measurementMethodConfirmed: boolean
}

export interface LocalDatasetRecordV4 extends Omit<LocalDatasetRecordV3, 'schemaVersion'> {
  schemaVersion: 'local-dataset-v4'
  textures: (TextureRecord | null)[]
}

export type LocalDatasetRecord = LocalDatasetRecordV1 | LocalDatasetRecordV2 | LocalDatasetRecordV3 | LocalDatasetRecordV4

export interface AnalysisProjectRecord {
  schemaVersion: 'analysis-project-v1'
  id: string
  name: string
  datasetId: string
  createdAt: string
  updatedAt: string
}

export interface DatasetTombstone {
  schemaVersion: 'dataset-tombstone-v1'
  datasetId: string
  deletedAt: string
  revision: number
}

export interface WorkspaceState {
  schemaVersion: 'soil-workspace-v2'
  revision: number
  projects: AnalysisProjectRecord[]
  localDatasets: LocalDatasetRecord[]
  datasetTombstones: DatasetTombstone[]
}

export type WorkspaceDataset = ProvidedDatasetDefinition | LocalDatasetRecord
