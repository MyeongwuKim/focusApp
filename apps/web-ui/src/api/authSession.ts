import { useAuthStore } from "../stores/useAuthStore";
import { getApiSessionScope } from "./graphqlEndpoint";

let generation = 0;
useAuthStore.subscribe((next, previous) => {
  if (next.token !== previous.token || next.apiOrigin !== previous.apiOrigin) generation += 1;
});

export type AuthSessionSnapshot = { apiScope: string; generation: number };

/** 요청을 시작한 로그인 세대와 API 환경을 저장해서 계정 전환 후 도착한 결과를 판별한다. */
export function captureAuthSession(): AuthSessionSnapshot {
  return { apiScope: getApiSessionScope(), generation };
}

export function isCurrentAuthSession(snapshot: AuthSessionSnapshot) {
  return snapshot.apiScope === getApiSessionScope() && snapshot.generation === generation;
}

export function getAuthSessionGeneration() { return generation; }

/** 과거 세대의 응답을 현 캐시·화면에 전달하지 않는다. 토큰 등 민감 값은 오류에 포함하지 않는다. */
export function assertCurrentAuthSession(snapshot: AuthSessionSnapshot) {
  if (!isCurrentAuthSession(snapshot)) throw new DOMException("Login session changed", "AbortError");
}
