// 병렬분석 1,000회 모의를 화면 밖 스레드에서 구한다(814×21에서 약 1초, 3,000×40이면 약 9초).
// 같은 함수·같은 seed라 메인 스레드에서 구한 값과 똑같다.
import { parallelAnalysisThresholds } from './mds-analysis'

interface ParallelRequest {
  id: number
  rows: number
  indicators: number
}

self.onmessage = (event: MessageEvent<ParallelRequest>) => {
  const { id, rows, indicators } = event.data
  try {
    const thresholds = parallelAnalysisThresholds(rows, indicators)
    self.postMessage({ id, rows, indicators, thresholds })
  } catch (reason) {
    self.postMessage({ id, rows, indicators, error: reason instanceof Error ? reason.message : String(reason) })
  }
}
