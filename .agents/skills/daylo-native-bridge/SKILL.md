---
name: daylo-native-bridge
description: Daylo WebView 메시지, iOS Live Activity·Dynamic Island, AppIntent, 알림 딥링크와 기기 상태 전달을 다룬다. 앱 내부 시간 계산만 바뀌면 daylo-focus-timer를 선택한다.
---

# 웹과 기기 사이의 상태 전달

- PRD AC-11과 ARCHITECTURE의 해당 계약을 확인한다. 웹 발신은 `apps/web-ui/src/utils/nativeBridge.ts`와 `apps/mobile/src/features/bridge/routeWebViewBridgeMessage.ts`에서 메시지명, 필수 필드, 응답과 실패 처리를 대조한다.
- 잠금 화면 조작은 `apps/mobile/targets/focus-live-activity/_shared/FocusLiveActivityControl.swift`의 직접 mutation부터 추적한다. 웹이 닫힌 상태에서 원래 날짜와 할 일에 적용되는지, 복귀 후 서버 결과가 WebView와 위젯에 일치하는지 본다.
- 변경한 메시지에 한해 구 Native의 capability 부재, 중복·지연 응답, 로그아웃 후 도착한 응답을 확인한다. 기존 URL과 메시지를 보존하고 민감한 payload는 기록하지 않는다.
- Native 변경은 `pnpm -C apps/mobile lint`부터 시작한다. 테스트 기기에서 영향받는 백그라운드·종료 후 재진입, 알림 또는 AppIntent 조작을 재현한다. OS, 앱·웹 조합과 모의 검증 여부를 보고한다.
