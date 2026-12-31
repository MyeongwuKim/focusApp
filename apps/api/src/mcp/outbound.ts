// MCP 전용 프로세스만 사용한다. SDK 내부의 fetch도 동일한 소셜 인증 목적지로 제한한다.
const allowed = new Map([
  ["https://oauth2.googleapis.com/token", "POST"],
  ["https://www.googleapis.com/oauth2/v3/certs", "GET"],
  ["https://appleid.apple.com/auth/revoke", "POST"],
  ["https://appleid.apple.com/auth/token", "POST"],
  ["https://appleid.apple.com/auth/keys", "GET"],
]);

export function socialFetch(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (allowed.get(request.url) !== request.method) {
      throw new Error("MCP outbound request denied");
    }
    return send(request, { redirect: "error" });
  };
}
