import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getBearerToken, resolveUserIdFromSessionToken } from "../../common/auth/session.js";
import { withAiQuota } from "../../common/ai-quota.js";
import { env } from "../../config/env.js";
import { generateScript } from "./replay-ai.js";
import { scriptBrief, scriptInput, type Script, type ScriptInput } from "./replay-script.js";

/** 다른 AI 기능과 하루 사용량을 공유한다. 외부 요청 중에는 트랜잭션을 열어 두지 않는다. */
async function createScript(userId: string, sessionToken: string, id: string, input: ScriptInput) {
  const key = env.OPENAI_API_KEY;
  if (!key) throw new Error("REPLAY_DISABLED");
  return withAiQuota(userId, sessionToken, id, () => generateScript(scriptBrief(input), key));
}

/** 같은 사용자·같은 편집본의 동시 요청은 하나로 묶고 검증된 자막만 메모리에 보관한다. */
export function registerReplayRoute(app: FastifyInstance, authenticatedUser: (request: FastifyRequest) => string | undefined) {
  const cache = new Map<string, { script: Script; expires: number }>();
  const pending = new Map<string, Promise<Script>>();
  app.post("/api/replay/script", {
    bodyLimit: 32_768,
    errorHandler(error, _request, reply) {
      return reply.code(error.statusCode ?? 500).send({ message: "리플레이 요청을 처리할 수 없어요." });
    },
  }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const userId = authenticatedUser(request);
    const token = getBearerToken(request);
    if (!userId || !token) return reply.code(401).send({ message: "로그인이 필요해요." });
    const parsed = scriptInput.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ message: "리플레이 요청을 확인해 주세요." });
    const id = createHash("sha256").update(JSON.stringify([userId, parsed.data])).digest("hex");
    const hit = cache.get(id);
    if (hit && hit.expires > Date.now()) return hit.script;
    try {
      const job = pending.get(id) ?? createScript(userId, token, id, parsed.data).finally(() => pending.delete(id));
      pending.set(id, job);
      const script = await job;
      if (await resolveUserIdFromSessionToken(token, { refreshExpiresAt: false }) !== userId) {
        throw new Error("UNAUTHORIZED");
      }
      if (cache.size >= 256) cache.delete(cache.keys().next().value!);
      cache.set(id, { script, expires: Date.now() + 86_400_000 });
      return script;
    } catch (error) {
      const code = error instanceof Error ? error.message : null;
      const status = code === "UNAUTHORIZED" ? 401 : code === "AI_LIMIT" ? 429 : 503;
      return reply.code(status).send({ message: "지금은 대사를 만들 수 없어요." });
    }
  });
}
