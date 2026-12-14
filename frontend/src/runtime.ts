export type AppMode = 'public_demo' | 'local_dev' | 'production'

export interface RuntimeStatus {
  status: 'ok'
  mode: AppMode
  observedResearchEnabled: boolean
  observedEvaluationEnabled: boolean
  qaEnabled: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeRuntimeStatus(value: unknown): RuntimeStatus {
  if (!isRecord(value)) throw new Error('런타임 상태 응답이 객체가 아닙니다.')
  const keys = Object.keys(value).sort()
  const expectedKeys = [
    'mode', 'observed_evaluation_enabled', 'observed_research_enabled', 'qa_enabled', 'status',
  ]
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
    throw new Error('런타임 상태 응답 필드가 엄격한 계약과 일치하지 않습니다.')
  }
  if (value.status !== 'ok') throw new Error('런타임 상태가 정상 상태가 아닙니다.')
  const mode = value.mode
  if (mode !== 'public_demo' && mode !== 'local_dev' && mode !== 'production') {
    throw new Error('알 수 없는 런타임 모드입니다.')
  }
  if (typeof value.observed_research_enabled !== 'boolean') {
    throw new Error('관측 연구 기능 상태가 boolean이 아닙니다.')
  }
  if (typeof value.observed_evaluation_enabled !== 'boolean') {
    throw new Error('평가 설계 기능 상태가 boolean이 아닙니다.')
  }
  if (mode !== 'local_dev' && value.observed_research_enabled) {
    throw new Error('관측 연구 기능은 local_dev에서만 활성화될 수 있습니다.')
  }
  if (value.observed_evaluation_enabled && !value.observed_research_enabled) {
    throw new Error('평가 설계 기능은 관측 연구 기능이 켜진 local_dev에서만 활성화될 수 있습니다.')
  }
  if (typeof value.qa_enabled !== 'boolean') {
    throw new Error('문헌 Q&A 기능 상태가 boolean이 아닙니다.')
  }
  return {
    status: 'ok',
    mode,
    observedResearchEnabled: value.observed_research_enabled,
    observedEvaluationEnabled: value.observed_evaluation_enabled,
    qaEnabled: value.qa_enabled,
  }
}
