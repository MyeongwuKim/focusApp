import type { Limits } from "./limits.js";
import type { FastifyInstance } from "fastify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { registerProbe } from "./probe/index.js";

import type { Access } from "./core/contracts.js";
import { registerCore, type Core } from "./core/tools.js";

type ResourceOptions = {
  origin: string;
  secret: Buffer;
  probe: boolean;
  core?: Core;
  limits?: Limits;
  verify(token: string): Promise<Access | null>;
};

const metadataPath = "/.well-known/oauth-protected-resource/mcp";
const scopes = ["tasks:read", "tasks:create", "notes:write"];

/** 인가된 연결마다 상태 없는 SDK transport를 만들어 다른 요청의 계정과 응답이 섞이지 않게 한다. */
export function registerResource(app: FastifyInstance, options: ResourceOptions) {
  const resource = options.origin + "/mcp";
  const challenge = 'Bearer resource_metadata="' + options.origin + metadataPath + '"';
  // 첫 연결에서 세 권한을 함께 제안한다. 실제 권한은 사용자가 동의한 grant와 토큰으로 제한한다.
  const initialChallenge = options.core ? challenge + `, scope="${scopes.join(" ")}"` : challenge;
  app.get(metadataPath, async () => ({
    resource,
    authorization_servers: [options.origin],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
  }));
  app.get("/mcp", async (_, reply) => reply.code(405).header("allow", "POST").send());
  app.post("/mcp", async (req, reply) => {
    const { origin, authorization } = req.headers;
    if (origin && origin !== options.origin && origin !== "https://chatgpt.com") {
      return reply.code(403).send();
    }
    const token = /^Bearer ([a-zA-Z0-9._~+/-]+=*)$/i.exec(authorization ?? "")?.[1];
    const access = token ? await options.verify(token) : null;
    if (!access) {
      const wait = await options.limits?.ingress(req.ip, authorization ? "invalid" : "challenge");
      if (wait) return reply.code(429).header("Retry-After", wait).send({ error: "rate_limited" });
      const header = authorization ? challenge + ', error="invalid_token"' : initialChallenge;
      return reply.code(401).header("www-authenticate", header).send();
    }
    const body = req.body as { method?: unknown; params?: { name?: unknown } } | null;
    if (Array.isArray(body)) return reply.code(400).send({ error: "invalid_request" });
    if (body?.method === "tools/call" && options.limits) {
      const wait = await options.limits.tool(access, body.params?.name);
      if (wait) return reply.code(429).header("Retry-After", wait).send({ error: "rate_limited" });
    }
    const core = access.accountId.startsWith("demo:") ? undefined : options.core;
    if (core && !await core.active(access)) {
      return reply.code(401).header("www-authenticate", challenge + ', error="invalid_token"').send();
    }
    if (!core && !access.scopes.includes("tasks:read")) {
      return reply.code(403).header("www-authenticate",
        challenge + ', error="insufficient_scope", scope="tasks:read"').send();
    }

    const server = new McpServer({ name: "daylo-development", version: "0.1.0" }, {
      capabilities: { tools: {} },
    });
    if (core) registerCore(server, core, access, challenge);
    if (options.probe && access.scopes.includes("tasks:read")) registerProbe(server, access.grantId, options.secret);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      // 인증은 여기서 끝내며 도구에 Bearer·쿠키·프록시 헤더를 전달하지 않는다.
      const headers = new Headers();
      for (const name of ["accept", "content-type", "mcp-protocol-version"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const response = await transport.handleRequest(
        new Request(resource, { method: "POST", headers }), { parsedBody: req.body },
      );
      const contentType = response.headers.get("content-type");
      if (contentType) reply.type(contentType);
      return reply.code(response.status).send(await response.text());
    } finally {
      await server.close();
    }
  });
}
