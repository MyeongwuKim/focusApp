---
name: daylo-daily-pages
description: Daylo DailyLog 날짜별 기록, Day Index, 페이지 선택·정렬·전환·완료와 미완료 할 일 이월의 데이터 정합성을 다룬다. Flip 시각 효과만 변경하면 daylo-ui-regression을 선택한다.
---

# 날짜와 페이지의 일관성

- PRD AC-01·06·07·09·10 중 해당 조건과 ARCHITECTURE의 날짜 쓰기 계약을 찾는다. `apps/web-ui/src/features/daylo/`, `apps/api/src/modules/daily-log/`, `apps/api/src/modules/carry/` 중 바뀌는 경로만 읽는다.
- 페이지 정보가 없는 기존 기록과 여러 페이지가 있는 기록을 준비한다. 날짜 이동과 같은 날짜의 페이지 이동을 구분하고 정렬·삭제·완료 후 선택 페이지, 할 일 ID, 타이머·알림 필드와 날짜별 집계를 재조회한다.
- 미완료 이월과 회고 제안 추가를 구분한다. 제안은 `thoughtSuggestionId`와 빈 `todoIds`로 요청하고 오래된 제안 거부와 중복 추가 방지를 확인한다.
- 이월은 원본과 대상 날짜를 함께 비교한다. 선택한 미완료 항목만 처리되고 중복 요청, 오래된 revision, 동시 완료와 중간 실패에도 중복 생성이나 부분 반영이 없는지 확인한다. 실제 원자성과 롤백은 지정 테스트 DB에서만 판정한다.
- 범위에 맞게 `pnpm -C apps/web-ui test pageModel.test.ts CarryForm.test.tsx`, `pnpm -C apps/web-ui e2e daylo-renewal.spec.ts`, `pnpm -C apps/api test daily-log.service.test.ts`를 선택한다. 테스트 DB 조건을 확인한 뒤 `pnpm -C apps/api test carry.integration.test.ts`를 수행하고 건너뛴 사례를 구분한다.
