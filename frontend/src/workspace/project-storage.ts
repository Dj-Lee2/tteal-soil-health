import { prepKey } from '../observed/prep-selection'
import { frameworksKey, legacyFrameworksKey } from '../observed/shi-frameworks'
import {
  mdsHandoffKey,
  mdsInputModeKey,
  mdsMethodKey,
  pcaOptionsKey,
} from '../observed/mds-selection'
import { lastProjectStageKey } from './project-entry'

const GLOBAL_WORKING_FRAMEWORK_KEY = 'soil.working.v2'

export function workingFrameworkKey(storageScope: string): string {
  return storageScope === 'upland'
    ? GLOBAL_WORKING_FRAMEWORK_KEY
    : `soil.working.${storageScope}.v3`
}

export function projectScopedStorageKeys(projectId: string): readonly string[] {
  if (!projectId.startsWith('project-')) throw new Error('프로젝트 저장 범위 ID가 올바르지 않습니다.')
  return [
    workingFrameworkKey(projectId),
    frameworksKey(projectId),
    legacyFrameworksKey(projectId),
    mdsHandoffKey(projectId),
    pcaOptionsKey(projectId),
    mdsMethodKey(projectId),
    mdsInputModeKey(projectId),
    prepKey(projectId),
    lastProjectStageKey(projectId),
  ]
}
