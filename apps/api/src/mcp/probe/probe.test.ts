import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerProbe } from "./index.js";

const secret = randomBytes(32);
const clients: Client[] = [];
async function connect(grant: string) {
  const server = new McpServer({ name: "test", version: "1" });
  registerProbe(server, grant, secret);
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(left);
  const client = new Client({ name: "test", version: "1" });
  clients.push(client);
  await client.connect(right);
  return client;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(clients.splice(0).map(client => client.close()));
});

describe("MCP Apps synthetic probe", () => {
  it("links a static card and marks both follow-up tools as app-only", async () => {
    const client = await connect("a");
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(["daylo_probe", "daylo_probe_review", "daylo_probe_confirm"]);
    for (const tool of tools.slice(1)) {
      expect(tool._meta?.ui).toEqual({ visibility: ["app"] });
    }
    const uri = (tools[0]._meta?.ui as { resourceUri: string }).resourceUri;
    const { contents } = await client.readResource({ uri });
    expect(contents[0].mimeType).toEqual("text/html;profile=mcp-app");
    if (!("text" in contents[0])) throw new Error("Missing card HTML");
    expect(contents[0].text).toContain("ui/initialize");
    expect(contents[0].text).toContain("tools/call");
  });

  it("checks grant, reviewed selection and expiry while repeated confirmations never save", async () => {
    const client = await connect("a");
    const other = await connect("b");
    const initial = await client.callTool({ name: "daylo_probe", arguments: {} });
    const review = { ...initial._meta, ids: ["walk"] };
    const confirm = (args: Record<string, unknown>, who = client) =>
      who.callTool({ name: "daylo_probe_confirm", arguments: args });
    expect((await confirm(review)).isError).toBe(true);
    const result = await client.callTool({ name: "daylo_probe_review", arguments: review });
    const args = result._meta!;
    expect(args.proof).toBeTypeOf("string");
    expect(JSON.stringify({ ...result, _meta: undefined })).not.toContain(args.proof);
    expect((await confirm(args, other)).isError).toBe(true);
    expect((await confirm({ ...args, ids: ["read"] })).isError).toBe(true);
    expect((await confirm({ ...args, confirmed: true })).isError).toBe(true);
    for (const replay of await Promise.all([confirm(args), confirm(args)])) {
      expect(replay.structuredContent).toEqual({ verified: true, saved: false });
    }
    vi.spyOn(Date, "now").mockReturnValue(Number(args.expiresAt));
    expect((await confirm(args)).isError).toBe(true);
  });

  it("refuses duplicate IDs, arbitrary content and expired or missing proofs", async () => {
    const client = await connect("c");
    const sample = await client.callTool({ name: "daylo_probe", arguments: {} });
    for (const ids of [[], ["read", "read"], ["unknown"]]) {
      const result = await client.callTool({ name: "daylo_probe_review", arguments: { ...sample._meta, ids } });
      expect(result.isError).toBe(true);
    }
    const args = { ids: ["walk"] };
    const missing = await client.callTool({ name: "daylo_probe_review", arguments: args });
    expect(missing.isError).toBe(true);
    vi.spyOn(Date, "now").mockReturnValue(Number(sample._meta!.expiresAt));
    const expired = await client.callTool({ name: "daylo_probe_review", arguments: { ...sample._meta, ...args } });
    expect(expired.isError).toBe(true);
  });
});
