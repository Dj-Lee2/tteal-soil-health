import { describe, expect, it } from 'vitest'
import appSource from '../App.tsx?raw'
import layoutSource from '../components/ObservedResearchLayout.tsx?raw'
import dataSource from '../pages/ObservedDataPage.tsx?raw'
import workspaceSource from '../pages/WorkspacePages.tsx?raw'
import styles from '../styles.css?raw'

describe('public workbench nonessential metadata guard', () => {
  it('keeps raw artifact metadata out of public workbench screens', () => {
    expect(dataSource).not.toContain('OBSERVED_EXPORT_PATHS')
    expect(dataSource).not.toContain('원본 내려받기와 재현성 정보')
    expect(dataSource).not.toContain('<dt>스냅샷 생성</dt>')
    expect(dataSource).not.toContain('sourceSha256')
    expect(dataSource).not.toContain('안정 추적키')
    expect(dataSource).not.toContain('해석 전에 보완해야 할 메타데이터')

    expect(appSource).not.toContain('공개 데모와 로컬')
    expect(layoutSource).not.toContain('project-sidebar__source')
    expect(layoutSource).not.toContain('데이터를 바꾸면 기존 프로젝트를 덮지 않고 새 분석을 만듭니다.')
    expect(workspaceSource).toContain('title="프로젝트"')

    expect(styles).not.toContain('observed-raw-assets')
    expect(styles).not.toContain('.project-sidebar__source')
  })

  it('uses a docs-style project overview (intro + summary cards + stage list), not the old pipeline diagram', () => {
    expect(appSource).toContain('<Route path="overview" element={<ProjectOverviewPage />} />')
    expect(appSource).not.toContain('WorkbenchPipeline')
  })
})
