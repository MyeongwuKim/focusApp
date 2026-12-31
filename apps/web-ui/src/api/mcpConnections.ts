import { assertCurrentAuthSession, type AuthSessionSnapshot } from "./authSession";
import { buildAuthHeaders } from "./authHeaders";
import { fetchWithBackendStatus } from "./backendConnectivity";
import { getApiOrigin } from "./graphqlEndpoint";
import { useAuthStore } from "../stores/useAuthStore";

export type McpConnection = {
  id: string;
  createdAt: string;
  expiresAt: string;
  scopes: string[];
};

function isConnection(value: unknown): value is McpConnection {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<McpConnection>;
  return typeof row.id === "string" && /^[0-9a-f]{64}$/.test(row.id)
    && typeof row.createdAt === "string" && Number.isFinite(Date.parse(row.createdAt))
    && typeof row.expiresAt === "string" && Number.isFinite(Date.parse(row.expiresAt))
    && Array.isArray(row.scopes) && row.scopes.every(scope => typeof scope === "string");
}

// 연결 관리에는 현재 앱 세션만 쓴다. 리디렉션과 캐시를 막고 다른 세대로 넘어간 결과를 버린다.
async function request(session: AuthSessionSnapshot, path: string, init: RequestInit) {
  assertCurrentAuthSession(session);
  if (!useAuthStore.getState().token) throw new Error("AUTH_TOKEN_MISSING");
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  else init.signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 10_000);
  try {
    const response = await fetchWithBackendStatus(getApiOrigin() + "/auth/mcp/" + path, {
      ...init, signal: controller.signal, headers: buildAuthHeaders(), cache: "no-store", redirect: "error", credentials: "omit",
    });
    assertCurrentAuthSession(session);
    if (path === "connections" && response.status === 404) return null;
    if (!response.ok) throw new Error("CONNECTION_REQUEST_FAILED");
    // 파싱 오류에 응답 일부가 담길 수 있으므로 원문을 오류 수집기에 전달하지 않는다.
    const body = await response.json().catch(() => null);
    assertCurrentAuthSession(session);
    if (!body || typeof body !== "object") throw new Error("INVALID_CONNECTION_RESPONSE");
    return body;
  } finally {
    window.clearTimeout(timer);
    init.signal?.removeEventListener("abort", abort);
  }
}

/** 이전 API의 404만 미지원으로 처리하고 잘못된 목록을 연결 없음으로 표시하지 않는다. */
export async function listConnections(session: AuthSessionSnapshot, signal: AbortSignal): Promise<McpConnection[] | null> {
  const body = await request(session, "connections", { signal });
  if (body === null) return null;
  if (!Array.isArray(body?.connections) || !body.connections.every(isConnection)) throw new Error("INVALID_CONNECTION_LIST");
  return body.connections;
}

/** 선택한 연결 하나의 해제 결과만 확인한다. 응답이 불확실할 때 자동 재시도하지 않는다. */
export async function disconnect(session: AuthSessionSnapshot, id: string) {
  const body = await request(session, "disconnect", { method: "POST", body: JSON.stringify({ id }) });
  if (body?.ok !== true) throw new Error("DISCONNECT_NOT_CONFIRMED");
}
