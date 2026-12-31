import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { probeHtml } from "./widget.js";

const resourceUri = "ui://daylo/probe-v1.html";
const mimeType = "text/html;profile=mcp-app";
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const securitySchemes = [{ type: "oauth2", scopes: ["tasks:read"] }];
const cardOnly = { ui: { visibility: ["app"] }, securitySchemes };
const sampleId = z.enum(["walk", "read"]);
const selection = z.array(sampleId).min(1).max(2)
  .refine(ids => ids.length === new Set(ids).size);
const reviewSchema = z.strictObject({
  id: z.uuid(),
  expiresAt: z.int().positive(),
  proof: z.string().regex(/^[\w-]{43}$/),
  ids: selection,
});

const invalid = () => ({
  content: [{ type: "text" as const, text: "Invalid or expired demo. No data was saved." }],
  isError: true,
});

/**
 * 개발용 합성 카드. 호출자의 grant와 선택을 묶어 UI 전용 데이터의 왕복만 검사한다.
 * 서명은 클릭 증명이 아니며 만료 전 동일 요청은 재검증 가능하다. 영속 저장이나 업무 명령을 연결하지 않는다.
 */
export function registerProbe(server: McpServer, grantId: string, secret: Buffer): void {
  function proof(id: string, expiresAt: number, ids: string[]) {
    return createHmac("sha256", secret)
      .update(JSON.stringify(["daylo-probe-v1", grantId, id, expiresAt, ids]))
      .digest("base64url");
  }

  server.registerResource("daylo-probe", resourceUri, { mimeType }, () => ({
    contents: [{
      uri: resourceUri,
      mimeType,
      text: probeHtml,
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
    }],
  }));

  server.registerTool("daylo_probe", {
    description: "Open the Daylo synthetic card test. No real tasks are read or saved.",
    annotations,
    inputSchema: z.strictObject({}),
    _meta: { ui: { resourceUri }, securitySchemes },
  }, () => {
    const id = randomUUID();
    const expiresAt = Date.now() + 120_000;
    return {
      content: [{ type: "text", text: "Daylo card test only. No data will be saved." }],
      _meta: { id, expiresAt, proof: proof(id, expiresAt, []) },
    };
  });

  server.registerTool("daylo_probe_review", {
    description: "Check the selected sample items for a dry run.",
    annotations,
    inputSchema: reviewSchema,
    _meta: cardOnly,
  }, ({ id, expiresAt, proof: given, ids }) => {
    if (expiresAt <= Date.now() ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(proof(id, expiresAt, [])))) return invalid();
    return {
      content: [{ type: "text", text: "Sample selection verified. No data saved." }],
      _meta: { id, expiresAt, ids, proof: proof(id, expiresAt, ids) },
    };
  });

  server.registerTool("daylo_probe_confirm", {
    description: "Validate the sample selection without writing any data.",
    annotations,
    inputSchema: reviewSchema,
    _meta: cardOnly,
  }, ({ id, expiresAt, proof: given, ids }) => {
    if (expiresAt <= Date.now() ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(proof(id, expiresAt, ids)))) return invalid();
    return {
      content: [{ type: "text", text: "Card test passed. No tasks saved." }],
      structuredContent: { verified: true, saved: false },
    };
  });
}
