import { setHistoryEnabled } from "../features/thinking-space/historyPreference";
import { clearDeletedActivityPreference } from "../features/settings/activityPreference";
import { clearDeletedAccountTimers } from "../features/settings/timerDefaults";
import { useAuthStore } from "../stores";
import { assertCurrentAuthSession, captureAuthSession } from "./authSession";
import { fetchWithBackendStatus } from "./backendConnectivity";
import { getApiOrigin } from "./graphqlEndpoint";

async function postAuthAction(path: string, token: string | null, options?: { requireAuth?: boolean }) {
  const apiOrigin = getApiOrigin();
  const url = apiOrigin ? `${apiOrigin}${path}` : path;
  const requireAuth = options?.requireAuth ?? true;

  if (!token) {
    if (requireAuth) {
      throw new Error("AUTH_TOKEN_MISSING");
    }
    return;
  }

  const response = await fetchWithBackendStatus(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    throw new Error(`AUTH_ACTION_FAILED_${response.status}`);
  }
}

export async function logout() {
  const { token, clearAuth } = useAuthStore.getState();

  clearAuth();
  void postAuthAction("/auth/logout", token, { requireAuth: false }).catch(() => null);
}

export async function deleteAccount() {
  const session = captureAuthSession();
  const { token, clearAuth } = useAuthStore.getState();
  await postAuthAction("/auth/account/delete", token);
  assertCurrentAuthSession(session);
  setHistoryEnabled(false);
  clearDeletedAccountTimers();
  clearDeletedActivityPreference();
  clearAuth();
}
