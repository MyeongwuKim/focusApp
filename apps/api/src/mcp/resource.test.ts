import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerResource } from "./resource.js";
import type { Core } from "./core/tools.js";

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
    expect(response.headers["www-authenticate"]).not.toContain("scope=");
    const metadata = await app.inject(path);
    expect(metadata.json()).toMatchObject({ resource: origin + "/mcp", authorization_servers: [origin] });
    expect(verify).not.toHaveBeenCalled();
  });

  it("업무 도구의 첫 연결만 세 권한을 안내하고 만료 토큰에는 확장을 요청하지 않는다", async () => {
    const app = Fastify();
    const verify = vi.fn(async () => null);
    const core = { active: vi.fn() } as unknown as Core;
    registerResource(app, { origin, verify, core, probe: false, secret: Buffer.alloc(32) });
    try {
      const request = { method: "POST" as const, url: "/mcp", payload };
      const first = await app.inject(request);
      expect(first.statusCode).toBe(401);
      expect(first.headers["www-authenticate"]).toBe(
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="tasks:read tasks:create notes:write"`);
      expect(verify).not.toHaveBeenCalled();
      const expired = await app.inject({ ...request, headers });
      expect(expired.statusCode).toBe(401);
      expect(expired.headers["www-authenticate"]).toContain('error="invalid_token"');
      expect(expired.headers["www-authenticate"]).not.toContain("scope=");
      expect(core.active).not.toHaveBeenCalled();
    } finally { await app.close(); }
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

  it("업무 기능과 심사 모드를 함께 열어도 심사 연결에는 합성 도구만 노출한다", async () => {
    const app = Fastify();
    const active = vi.fn(async () => true);
    const core = { active, intents: { cardMode: "off" }, timeZone: "Asia/Seoul" } as unknown as Core;
    const scopes = ["tasks:read", "tasks:create", "notes:write"];
    registerResource(app, {
      origin, secret: Buffer.alloc(32), probe: true, core,
      verify: async token => ({ accountId: token === "reviewer" ? "demo:sample" : "normal-user",
        grantId: "synthetic-grant", scopes }),
    });
    const post = (token: string, body: object = payload) => app.inject({
      method: "POST", url: "/mcp", headers: { ...headers, authorization: "Bearer " + token }, payload: body,
    });
    try {
      const [normal, demo] = await Promise.all([post("normal"), post("reviewer")]);
      const tools = (response: typeof demo) => response.json().result.tools.map((tool: { name: string }) => tool.name);
      const business = ["list_tasks", "prepare_tasks", "prepare_note"];
      expect(tools(normal)).toEqual(expect.arrayContaining(business));
      expect(tools(demo).sort()).toEqual(["daylo_probe", "daylo_probe_confirm", "daylo_probe_review"]);
      const date = "2027-01-01";
      const timeZone = "Asia/Seoul";
      const proof = { id: "ef5d9573-48ea-437d-99ed-ded884824614", proof: "a".repeat(43) };
      const requests = {
        list_tasks: { timeZone, from: date, to: date, incompleteOnly: true },
        prepare_tasks: { timeZone, tasks: [{ date, title: "private-synthetic-task" }] },
        prepare_note: { timeZone, note: { date, text: "private-synthetic-note" } },
        daylo_review: { ...proof, ids: [], includeNote: true },
        daylo_confirm: proof,
        daylo_cancel: proof,
      };
      for (const [name, args] of Object.entries(requests)) {
        const denied = await post("reviewer", { ...payload, method: "tools/call",
          params: { name, arguments: args } });
        expect(denied.statusCode).toBe(200);
        expect(!!denied.json().error || !!denied.json().result?.isError).toBe(true);
        expect(denied.body).not.toMatch(/private-synthetic|Bearer reviewer|demo:sample|synthetic-grant|normal-user/);
        expect(denied.body).not.toContain(proof.proof);
      }
      expect(active).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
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
