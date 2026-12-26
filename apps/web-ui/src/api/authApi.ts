import { setHistoryEnabled } from "../features/thinking-space/historyPreference";
import { setInsights } from "../features/next-action/preference";
import { clearDeletedActivityPreference } from "../features/settings/activityPreference";
import { clearDeletedAccountTimers } from "../features/settings/timerDefaults";
import { useAuthStore } from "../stores";
import { assertCurrentAuthSession, captureAuthSession, isCurrentAuthSession } from "./authSession";
import { fetchWithBackendStatus } from "./backendConnectivity";
import { getApiOrigin } from "./graphqlEndpoint";

async function postAuthAction(path: string, token: string | null, signal?: AbortSignal) {
  const apiOrigin = getApiOrigin();
  const url = apiOrigin ? `${apiOrigin}${path}` : path;
  if (!token) throw new Error("AUTH_TOKEN_MISSING");

  const response = await fetchWithBackendStatus(url, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    throw new Error(`AUTH_ACTION_FAILED_${response.status}`);
  }
  return response;
}

/** 서버의 세션 폐기를 확인해야 로그아웃을 완료한다. 늦은 응답으로 이후 로그인한 계정을 지우지 않는다. */
export async function logout() {
  const session = captureAuthSession();
  const { token, clearAuth } = useAuthStore.getState();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  try {
    const response = await postAuthAction("/auth/logout", token, controller.signal);
    if ((await response.json())?.ok !== true) throw new Error("LOGOUT_NOT_CONFIRMED");
  } catch {
    return isCurrentAuthSession(session) ? "retry" : "changed";
  } finally {
    window.clearTimeout(timer);
  }
  if (!isCurrentAuthSession(session)) return "changed";
  clearAuth();
  return "complete";
}

export async function deleteAccount() {
  const session = captureAuthSession();
  const { token, clearAuth } = useAuthStore.getState();
  await postAuthAction("/auth/account/delete", token);
  assertCurrentAuthSession(session);
  setHistoryEnabled(false);
  setInsights(false);
  clearDeletedAccountTimers();
  clearDeletedActivityPreference();
  clearAuth();
}
