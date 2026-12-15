---
name: daylo-focus-timer
description: Daylo 집중 시작·일시정지·재개·완료, 휴식 세션, 실제 집중 시간과 페이지 이동 후 타이머 복구를 다룬다. 위젯 전달만 바뀌면 daylo-native-bridge를 선택한다.
---

# 집중·휴식 시간 검증

- PRD AC-09~11 중 해당 기준을 찾고 `apps/api/src/modules/daily-log/daily-log.service.ts`에서 변경할 전이와 호출부를 확인한다. 테스트 날짜, UUID, 고정한 시각과 기존 저장값을 기록한다.
- 시작 → 일시정지 → 재개 → 완료와 휴식 시작 → 중복 시작 → 종료 중 관련 경로를 실행한다. 저장된 시각, 누적 제외 시간, 실제 집중 시간과 완료 집계를 비교한다. 화면 갱신 횟수로 경과 시간을 계산하지 않는다.
- 페이지 이동, 자정, 백그라운드 복귀, 같은 동작 재전송 중 영향을 받는 조건을 선택한다. 원래 날짜와 UUID로 재조회해 타이머·알림이 중복되거나 다른 항목으로 옮겨가지 않는지 본다.
- 서버 변경은 `pnpm -C apps/api test daily-log.service.test.ts`로 시작한다. 화면 표시와 저장 결과를 따로 보고한다. 기기 계약까지 바뀌면 daylo-native-bridge를 함께 적용한다.
