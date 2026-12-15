---
name: daylo-thinking-space
description: Daylo Thinking Space 원문 저장, AI 추출·분류, 날짜와 중복 판정, 할 일 확정·취소·재시도 및 보관함 연결을 다룬다. 키보드 배치나 모션만 다루면 daylo-ui-regression을 선택한다.
---

# 원문부터 할 일 확정까지

- PRD AC-03~05·08 중 관련 조건을 선택한다. `apps/web-ui/src/features/thinking-space/useThinkingDraft.ts`와 `apps/api/src/modules/thought/`에서 최초로 어긋난 단계를 원문 저장, 추출, 검토, 확정, 결과 표시로 구분한다.
- 합성 원문으로 저장 응답 유실과 AI 실패를 구별한다. 저장 확인 전 AI 호출 금지, 동일 요청 재전송 시 기록 중복 방지, 취소와 늦은 응답의 경합, 실행 취소 뒤 원문 보존을 해당 경로에서 검증한다.
- 추출 변경은 할 일 없는 일기, 자기정정, 명시 날짜·모호한 날짜, 미완료 중복·완료 후 반복을 대조한다. 선택과 확정 결과의 ID·날짜·페이지를 비교한다. 여러 날짜 쓰기가 변하면 daylo-daily-pages로 원자성도 검증한다.
- 영향에 따라 `pnpm -C apps/api test thought-extraction.test.ts thought.service.test.ts`, `pnpm -C apps/web-ui test useThinkingDraft.test.tsx`, `pnpm -C apps/web-ui e2e daylo-thinking.spec.ts`에서 선택한다. 모의 응답과 승인된 실연동을 분리하고 실제 원문·토큰은 남기지 않는다.
