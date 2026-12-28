import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerResource } from "./resource.js";

const origin = "https://mcp.test";
const headers = { accept: "application/json, text/event-stream", authorization: "Bearer example" };
const payload = { id: 1, jsonrpc: "2.0", method: "tools/list" };

function fixture(probe = false, scopes = ["tasks:read"]) {
  const app = Fastify();
  const verify = vi.fn(async (token: string) => token === "example"
    ? { grantId: "grant", accountId: "demo:test", scopes } : null);
  registerResource(app, { verify, origin, probe, secret: Buffer.alloc(32) });
  return { verify, post: (extra = {}, body: object = payload) => app.inject({
    method: "POST", url: "/mcp", payload: body, headers: { ...headers, ...extra },
  }), app };
}

describe("MCP 보호 리소스", () => {
  it("공개 metadata와 인증 challenge의 resource가 일치한다", async () => {
    const { app, post, verify } = fixture();
    const response = await post({ authorization: "" });
    expect(response.statusCode).toBe(401);
    const path = "/.well-known/oauth-protected-resource/mcp";
    expect(response.headers["www-authenticate"]).toContain(origin + path);
    const metadata = await app.inject(path);
    expect(metadata.json()).toMatchObject({ resource: origin + "/mcp", authorization_servers: [origin] });
    expect(verify).not.toHaveBeenCalled();
  });

  it("외부 Origin은 검증 전에 거부하고 모바일·웹 자격으로 접근할 수 없다", async () => {
    const { verify, post } = fixture();
    expect((await post({ origin: "https://untrusted.invalid" })).statusCode).toBe(403);
    expect(verify).not.toHaveBeenCalled();
    expect((await post({ authorization: "Bearer native" })).statusCode).toBe(401);
    expect((await post({ authorization: "", cookie: "__Host-daylo-web=session" })).statusCode).toBe(401);
    const denied = await fixture(true, ["tasks:create"]).post();
    expect(denied.statusCode).toBe(403);
    expect(denied.headers["www-authenticate"]).toContain("insufficient_scope");
  });

  it("기본 설정에서 도구를 공개하지 않으며 probe에서도 실제 업무 도구가 없다", async () => {
    expect((await fixture().post()).json().result.tools).toEqual([]);
    const { post } = fixture(true);
    const result = (await post()).json().result;
    expect(result.tools.map((tool: { name: string }) => tool.name).sort())
      .toEqual(["daylo_probe", "daylo_probe_confirm", "daylo_probe_review"]);
    const denied = await post({}, { ...payload, method: "tools/call", params: {
      name: "confirm_tasks", arguments: { confirmed: true },
    } });
    expect(denied.json().result?.isError || denied.json().error).toBeTruthy();
  });

  it("SDK 초기화 및 읽기 전용 합성 카드 응답에는 자격 증명이 없다", async () => {
    const { post } = fixture(true);
    const init = await post({}, { ...payload, method: "initialize", params: {
      clientInfo: { name: "test", version: "1" }, capabilities: {}, protocolVersion: "2025-06-18",
    } });
    expect(init.json().result.serverInfo.name).toBe("daylo-development");
    const result = await post({}, { ...payload, method: "tools/call", params: { name: "daylo_probe", arguments: {} } });
    expect(result.json().result._meta.proof).toBeTruthy();
    expect(result.body).not.toMatch(/Bearer example|demo:test/);
  });
});
