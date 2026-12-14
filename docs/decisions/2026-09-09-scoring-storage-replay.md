# 2026-09-09 AICc·저장 통합 시 React 재실행 정합성

- 통합 `876c52dfdca5999247e14d33895453b36d1203a6`의 전체 시험에서 370개 중 3개 실패를 확인했다. 각 worker에서 통과했던 AICc 전환 재실행 시험이 저장 envelope provider와 통합되면 `Maximum update depth exceeded`를 재현했다.
- 기존 낮은 우선순위 설정 전환이 남아 있는 동안 승인된 AICc updater가 동일 입력에 대해 새 설정 객체를 만들며 재실행된다. layout의 무조건적인 `setSnapshot(old => old)`와 auto-save의 무조건적인 `setWorkingWriteFailed(false)`가 새 root pass를 예약해 순환을 유지했다. fit의 수치나 cache 신뢰도 불일치가 원인은 아니었다.
- 해결: 확정된 snapshot을 별도 ref로 읽고 **표시 상태가 실제로 달라질 때만** layout update를 예약한다. 자동 저장 실패 flag도 실제 boolean 전환 때만 갱신한다. 저장 envelope setter는 내부 설정이 동일 객체일 때 이전 envelope를 반환한다.
- 기존 task generation/cleanup, 최초 승인과 rebase replay의 구별, 원래 사용자 설정 우선순위, before-paint bounds 재적합을 유지한다. fit 산식·통계 후보·bootstrap seed/반복수·저장 schema·계산 버전은 바꾸지 않는다.
- 통합 후 **AICc 47 + 저장 49 = 96개 시험**을 같은 assertion으로 재실행해 모두 통과했다. 기존 세 전환 시험을 삭제하거나 완화하지 않았다. 전체 게이트와 브라우저 증거는 별도 최종 release 기록으로 귀속한다.
