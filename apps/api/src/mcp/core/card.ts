import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Access } from "./contracts.js";
import type { Intents, Preview, Review } from "./intents.js";
import { cardHtml } from "./card-widget.js";

export const resourceUri = "ui://daylo/selection-v1.html";
const mimeType = "text/html;profile=mcp-app";
const proofInput = z.strictObject({ id: z.uuid(), proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const reviewInput = proofInput.extend({ ids: z.array(z.uuid()).max(20), includeNote: z.boolean() });

// 모델에 반환하는 본문과 분리하고, 검토 단계에서는 서버가 확정한 선택만 표시한다.
export function cardData(item: Preview | Review, proof: string, access: Access, dryRun: boolean) {
  const { id, expiresAt, draft, ids, snapshot } = item;
  return {
    id, expiresAt, timeZone: draft.timeZone, proof, dryRun,
    tasks: draft.tasks.flatMap(({ title, date, time }, i) =>
      "selected" in item && !item.selected.includes(ids[i]) ? [] : [{
        id: ids[i], title, date, time,
        ...(access.scopes.includes("tasks:read") && { duplicate: snapshot.duplicates[i] }),
      }]),
    note: "includeNote" in item && !item.includeNote ? undefined : draft.note,
  };
}

/** 앱 전용 노출은 클릭 증명이 아니다. 실제 카드 쓰기는 격리된 로컬 DB에서만 허용한다. */
export function registerCard(server: McpServer, intents: Intents, access: Access) {
  const dryRun = intents.cardMode === "dry-run";
  const hints = {
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ["app"] } },
  };
  async function run(action: () => Promise<CallToolResult>): Promise<CallToolResult> {
    try { return await action(); }
    catch { return { isError: true, content: [{ type: "text", text: "Unable to verify this request." }] }; }
  }
  server.registerResource("daylo-selection", resourceUri, { mimeType }, () => ({
    contents: [{ uri: resourceUri, mimeType, text: cardHtml,
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } } }],
  }));
  server.registerTool("daylo_review", {
    description: "Review selected Daylo items without saving.", inputSchema: reviewInput, ...hints,
  }, ({ id, proof, ids, includeNote }) => run(async () => {
    const review = await intents.review(access.accountId, id, ids, includeNote, { access, proof });
    return { content: [], _meta: { card: cardData(review, review.proof, access, dryRun) } };
  }));
  server.registerTool("daylo_cancel", {
    description: "Cancel the pending Daylo request.", inputSchema: proofInput, ...hints,
  }, ({ id, proof }) => run(async () => {
    await intents.cancel(access.accountId, id, { access, proof });
    return { content: [], structuredContent: { cancelled: true } };
  }));
  server.registerTool("daylo_confirm", {
    description: dryRun ? "Test confirmation without saving." : "Save reviewed Daylo items.",
    inputSchema: proofInput, ...hints,
  }, ({ id, proof }) => run(async () => {
    const receipt = await intents.confirm(access.accountId, id, proof, access);
    return { content: [], structuredContent: {
      saved: !dryRun, dryRun, taskCount: receipt.taskIds.length, noteSaved: !!receipt.noteId,
    } };
  }));
}
