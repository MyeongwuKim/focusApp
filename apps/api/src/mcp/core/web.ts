import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { registerIdentity } from "../identity/index.js";
import { language, page } from "../identity/pages.js";
import type { Intents, Preview, Receipt, Review } from "./intents.js";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const form = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("review"), csrf: token,
    ids: z.union([z.uuid(), z.array(z.uuid()).max(20)]).optional(), includeNote: z.literal("yes").optional() }),
  z.strictObject({ action: z.literal("confirm"), csrf: token, proof: token }),
  z.strictObject({ action: z.literal("cancel"), csrf: token }),
]);
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const text = (s: string) => `<span style="white-space:pre-wrap;unicode-bidi:plaintext">${escape(s)}</span>`;

function summary(data: Preview | Review, ko: boolean) {
  const review = "proof" in data ? data : null;
  const { tasks, timeZone, note } = data.draft;
  const rows = tasks.map((task, i) => {
    const id = data.ids[i];
    if (review && !review.selected.includes(id)) return "";
    const check = review ? "" : `<input type="checkbox" name="ids" value="${id}" checked>`;
    const duplicate = data.snapshot.duplicates[i] ? (ko ? " · 중복 가능" : " · Possible duplicate") : "";
    return `<p><label>${check} ${task.date} ${task.time ?? ""} · ${ko ? "1페이지" : "Page 1"}${duplicate}<br>${text(task.title)}</label></p>`;
  }).join("");
  const noteCheck = review ? "" :
    `<input type="checkbox" name="includeNote" value="yes"${tasks.length ? "" : " checked"}>`;
  const memo = note && (!review || review.includeNote)
    ? `<p><label>${noteCheck}
      Thinking Space · ${note.date}<br>${text(note.text)}</label></p>` : "";
  return `<p>${escape(timeZone)}</p>${rows}${memo}`;
}

/** 링크에는 후보 ID만 담고, 같은 웹 세션에서 제출한 폼만 검토와 확정에 사용한다. */
export function registerConfirmation(app: FastifyInstance, identity: Awaited<ReturnType<typeof registerIdentity>>,
  intents: Intents, origin: string, secret: Buffer) {
  async function handle(req: FastifyRequest, reply: FastifyReply) {
    const lang = language(req.headers["accept-language"]);
    const ko = lang === "ko";
    const render = (title: string, body: string) => page(reply, lang, title, body, origin);
    const receipt = (saved: Receipt) => render(ko ? "저장 완료" : "Saved",
      ko ? `할 일 ${saved.taskIds.length}개 · 메모 ${saved.noteId ? 1 : 0}개`
        : `Tasks saved · ${saved.taskIds.length} / Notes saved · ${saved.noteId ? 1 : 0}`);
    try {
      const id = z.uuid().parse((req.params as { id: string }).id);
      const path = "/confirm/" + id;
      // ChatGPT가 링크에 덧붙인 출처만 제거한다. 인증과 폼 제출에는 원래 경로만 사용한다.
      if (req.method === "GET" && req.url === path + "?utm_source=chatgpt.com") {
        return reply.redirect(path, 303);
      }
      if (req.url !== path) throw new Error();
      const session = await identity.current(req);
      if (!session) {
        if (req.method !== "GET") throw new Error();
        await identity.login(req, reply, path);
        return reply;
      }
      const { accountId } = session;
      const csrf = createHmac("sha256", secret).update(session.id + ":" + id).digest("base64url");
      const start = `<form method="post" action="${path}"><input type="hidden" name="csrf" value="${csrf}">`;
      const end = `</form>${start}<button name="action" value="cancel" style="background:#eeeafd;color:#4836af">${ko ? "취소" : "Cancel"}</button></form>`;
      if (req.method === "GET") {
        const preview = await intents.load(accountId, id);
        if (preview.receipt) return receipt(preview.receipt);
        return render(ko ? "저장할 항목 선택" : "Choose what to save",
          start + summary(preview, ko) + `<button name="action" value="review">${ko ? "선택 확인" : "Review selection"}</button>` + end);
      }
      if (req.headers.origin !== origin ||
          req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") throw new Error();
      const input = form.parse(req.body);
      if (!timingSafeEqual(Buffer.from(csrf), Buffer.from(input.csrf))) throw new Error();
      if (input.action === "cancel") {
        await intents.cancel(accountId, id);
        return render(ko ? "취소했어요" : "Canceled", "");
      }
      if (input.action === "confirm") {
        return receipt(await intents.confirm(accountId, id, input.proof, undefined, () => reply.raw.destroyed));
      }
      const ids = typeof input.ids === "string" ? [input.ids] : input.ids ?? [];
      const review = await intents.review(accountId, id, ids, !!input.includeNote);
      const counts = ko ? `할 일 ${ids.length}개 · 메모 ${review.includeNote ? 1 : 0}개`
        : `Tasks · ${ids.length} / Notes · ${review.includeNote ? 1 : 0}`;
      return render(ko ? "최종 확인" : "Confirm selection", start + summary(review, ko) +
        `<input type="hidden" name="proof" value="${review.proof}">
        <p>${counts}</p><button name="action" value="confirm">${ko ? "Daylo에 저장" : "Save to Daylo"}</button>` + end);
    } catch (error) {
      if (error instanceof Error && error.message === "DAILY_LOG_CONFLICT") {
        reply.code(409);
        return render(ko ? "할 일이 변경됐어요" : "Tasks changed",
          ko ? "새 미리보기를 요청해 다시 확인해 주세요." : "Request a fresh preview and review the changes.");
      }
      if (error instanceof Error && error.message === "THOUGHT_RECORD_LIMIT") {
        reply.code(429);
        return render(ko ? "메모 저장 한도에 도달했어요" : "Note limit reached",
          ko ? "선택한 항목은 저장되지 않았어요. 나중에 다시 시도해 주세요." : "Nothing was saved. Try again later.");
      }
      reply.code(403);
      return render(ko ? "요청을 확인할 수 없어요" : "Unable to verify request",
        ko ? "계정과 저장 결과를 확인한 후 다시 미리보기를 요청해 주세요." : "Check your account and saved items before requesting a new preview.");
    }
  }
  app.get("/confirm/:id", handle);
  app.post("/confirm/:id", handle);
}
