import type { FastifyReply } from "fastify";
import type { SocialConfig } from "./social.js";

type Lang = "ko" | "en";
export const language = (header?: string): Lang => /^en\b/i.test(header ?? "") ? "en" : "ko";

/** 본문은 서버에서 구성한 HTML만 받는다. 동의 화면에서는 해당 client의 복귀 주소만 추가로 허용한다. */
export function page(reply: FastifyReply, lang: Lang, title: string, body: string, formActionOrigin?: string) {
  const target = formActionOrigin ? new URL(formActionOrigin).origin : "https://accounts.google.com https://appleid.apple.com";
  reply.header("Cache-Control", "no-store").header("Referrer-Policy", "same-origin")
    .header("Content-Security-Policy", `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${target}; style-src 'unsafe-inline'`);
  return reply.type("text/html; charset=utf-8").send(`<!doctype html><html lang="${lang}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Daylo · ${title}</title><style>
*{box-sizing:border-box}body{margin:0;padding:16px;background:#f8f7f4;color:#23232b;font:1rem/1.55 system-ui,sans-serif}
main{margin:8vh auto;max-width:26rem;background:white;padding:clamp(16px,5vw,32px);border-radius:22px;overflow-wrap:anywhere}
strong,a,summary{color:#5543cf}h1{font-size:1.5rem;line-height:1.35}summary{margin-top:20px;cursor:pointer}
button,input:not([type=checkbox]){display:block;width:100%;min-height:48px;font:inherit;padding:10px;margin:8px 0 14px;border:1px solid #88858f;border-radius:12px}
button{cursor:pointer;background:#6352e8;color:white;font-weight:600;border:none}
input[type=checkbox]{accent-color:#6352e8;width:18px;height:18px;vertical-align:middle}
:focus-visible{outline:3px solid #5543cf;outline-offset:3px}</style>
<main><strong>Daylo</strong><h1>${title}</h1>${body}</main></html>`);
}

export function loginPage(reply: FastifyReply, lang: Lang, csrf: string, config: SocialConfig & { reviewerEnabled?: boolean }) {
  const ko = lang === "ko";
  const hidden = `<input type="hidden" name="csrf" value="${csrf}">`;
  const providers = (["google", "apple"] as const).filter(p => config[p]).map(p => {
    const name = p === "google" ? "Google" : "Apple";
    return `<button name="provider" value="${p}">${ko ? name + "로 계속하기" : "Continue with " + name}</button>`;
  }).join("");
  return page(reply, lang, ko ? "Daylo 로그인" : "Sign in to Daylo",
    `<p>${ko ? "Daylo에서 사용하던 계정으로 로그인하세요. 연결 권한은 다음 단계에서 확인해요." : "Use your existing Daylo account. Review permissions after sign-in."}</p>
    <form method="post" action="/account/start">${hidden}${providers}</form>
    ${config.reviewerEnabled ? `<details><summary>${ko ? "OpenAI 심사자 로그인" : "OpenAI reviewer sign-in"}</summary>
    <form method="post" action="/account/reviewer">${hidden}
    <label>${ko ? "심사자 ID" : "Reviewer ID"}<input name="username" autocomplete="username" maxlength="80" required></label>
    <label>${ko ? "비밀번호" : "Password"}<input type="password" name="password" autocomplete="current-password" required maxlength="256"></label>
    <button>${ko ? "로그인" : "Sign in"}</button></form></details>` : ""}`);
}

function policyLink(url: string) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) throw new Error("Invalid policy URL");
  return target.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

export function signupPage(reply: FastifyReply, lang: Lang, csrf: string, terms: string, privacy: string) {
  const ko = lang === "ko";
  return page(reply, lang, ko ? "Daylo에 처음 오셨나요?" : "New to Daylo?",
    `<p>${ko ? "이미 계정이 있다면 가입하지 말고 기존 로그인 방법으로 다시 시작하세요." : "Already a member? Restart with your original sign-in method."}</p>
    <form method="post" action="/account/signup"><input type="hidden" name="csrf" value="${csrf}">
    <p><a target="_blank" rel="noreferrer" href="${policyLink(terms)}">${ko ? "이용약관" : "Terms"}</a> ·
    <a target="_blank" rel="noreferrer" href="${policyLink(privacy)}">${ko ? "개인정보처리방침" : "Privacy policy"}</a></p>
    <label><input type="checkbox" name="agree" value="yes" required>
    ${ko ? "처음 가입하며 약관에 동의하고 개인정보처리방침을 확인했습니다." : "I’m new, agree to the terms and have read the privacy policy."}</label>
    <button>${ko ? "계정 만들기" : "Create account"}</button>
    <button name="cancel" value="yes" formnovalidate>${ko ? "취소" : "Cancel"}</button></form>`);
}

export function errorPage(reply: FastifyReply, lang: Lang) {
  return page(reply.code(401), lang, lang === "ko" ? "로그인을 마치지 못했어요" : "Could not sign in",
    lang === "ko" ? "ChatGPT에서 다시 연결해 주세요." : "Please reconnect from ChatGPT.");
}
