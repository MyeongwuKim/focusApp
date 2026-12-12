import { animateFlowFlight } from "./flowFlight";
import "./flowMotion.css";
import type { ThoughtRecord, ThoughtResult } from "../../api/thoughtApi";
import { isThoughtSessionCurrent, type ThoughtSession } from "./thoughtDraft";
import { useAuthStore } from "../../stores/useAuthStore";

type TextStyle = Pick<CSSStyleDeclaration, "fontFamily" | "fontSize" | "fontWeight" | "lineHeight" | "letterSpacing" | "color">;
export type SourcePoint = {
  result: ThoughtResult;
  rect: DOMRect;
  text: string;
  style: TextStyle;
  wrap?: { first: DOMRect; editor: DOMRect };
};

function readTextStyle(element: HTMLElement): TextStyle {
  const { fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, color } = getComputedStyle(element);
  return { fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, color };
}

let activeCleanup: (() => void) | null = null;
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** 쿼리가 새로 그린 행은 시트 뒤에서 먼저 보이지 않도록 착지 직전까지 자리를 비운다. */
export function prepareThoughtFlow(record: ThoughtRecord, animate: boolean) {
  activeCleanup?.();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (!animate || reduced.matches || !window.CSS?.escape) return () => {};
  const targets = record.results
    .filter(result => result.status === "created" && result.dateKey === record.targetDateKey && result.todoId)
    .map(result => `[data-daylo-todo-id="${CSS.escape(result.todoId!)}"]`);
  if (!targets.length) return () => {};

  const mask = document.createElement("style");
  mask.textContent = `${targets.join(",")} { opacity: 0; pointer-events: none; }`;
  document.head.append(mask);
  const onRouteChange = () => {
    if (activeCleanup === release) release();
  };
  const release = () => {
    mask.remove();
    window.removeEventListener("pagehide", release);
    window.removeEventListener("hashchange", onRouteChange);
    reduced.removeEventListener("change", release);
    if (activeCleanup === release) activeCleanup = null;
  };
  activeCleanup = release;
  window.addEventListener("pagehide", release);
  window.addEventListener("hashchange", onRouteChange);
  reduced.addEventListener("change", release);
  return release;
}

function visibleRect(rect: DOMRect, boundary?: DOMRect) {
  return rect.width > 0 && rect.height > 0 && rect.right > Math.max(0, boundary?.left ?? 0) &&
    rect.left < Math.min(innerWidth, boundary?.right ?? innerWidth) &&
    rect.bottom > Math.max(0, boundary?.top ?? 0) &&
    rect.top < Math.min(innerHeight, boundary?.bottom ?? innerHeight);
}

/** 측정 가능한 실제 원문 구간만 이동 시작점으로 사용한다. */
export function captureSourcePoints(mirror: HTMLElement | null, editor: HTMLTextAreaElement | null, results: ThoughtResult[]) {
  if (!mirror || !editor) return [];
  const editorRect = editor.getBoundingClientRect();
  const points: SourcePoint[] = [];
  for (const span of mirror.querySelectorAll<HTMLElement>("[data-thought-source-index]")) {
    const result = results[Number(span.dataset.thoughtSourceIndex)];
    if (!result || result.status !== "created" || !result.todoId) continue;
    const lines = [...span.getClientRects()];
    const rect = lines.find(rect => visibleRect(rect, editorRect));
    if (!rect) continue;
    points.push({
      result, rect, text: span.textContent ?? "", style: readTextStyle(span),
      wrap: lines.length > 1 ? { first: lines[0], editor: editorRect } : undefined,
    });
  }
  return points;
}

/** 여러 줄에 걸친 구절은 원문 폭과 첫 줄 들여쓰기를 유지하고 편집기 밖의 줄은 가린다. */
function makeSource(point: SourcePoint) {
  const source = document.createElement("span");
  source.className = "daylo-thought-flight-source";
  const text = document.createElement("span");
  text.textContent = point.text;
  source.append(text);
  if (point.wrap) {
    const { first, editor } = point.wrap;
    const y = first.top - editor.top + (first.height - parseFloat(point.style.lineHeight)) / 2;
    Object.assign(source.style, {
      left: `${editor.left - point.rect.left}px`, top: `${editor.top - point.rect.top}px`,
      width: `${editor.width}px`, height: `${editor.height}px`, lineHeight: point.style.lineHeight,
      textIndent: `${first.left - editor.left}px`, whiteSpace: "pre-wrap",
    });
    Object.assign(text.style, { position: "relative", top: `${y}px` });
  }
  return source;
}

function findDestination(result: ThoughtResult) {
  if (!result.todoId || !result.pageId) return null;
  const pages = [...document.querySelectorAll<HTMLElement>("[data-daylo-page-id]")];
  const page = pages.find(item => item.dataset.dayloPageId === result.pageId && item.getClientRects().length > 0);
  if (!page) return null;
  const row = [...page.querySelectorAll<HTMLElement>("[data-daylo-todo-id]")].find(item => item.dataset.dayloTodoId === result.todoId);
  const title = row?.querySelector<HTMLElement>("[data-daylo-todo-title]");
  return row && title ? { page, row, title } : null;
}

/**
 * React 화면 전환과 독립된 한 번의 시각 레이어를 만든다. 실제 페이지·행이 준비되면
 * 원문 구간이 현재 제목 좌표로 이동하며, 중단 시에도 저장된 행은 반드시 복원한다.
 */
export async function runThoughtFlow(input: {
  record: ThoughtRecord;
  session: ThoughtSession;
  points: SourcePoint[];
  navigate: () => void;
  animate: boolean;
}) {
  const releaseMask = activeCleanup;
  const created = input.record.results.filter(result => result.status === "created" && result.dateKey === input.record.targetDateKey);
  const targetPage = created[0]?.pageId;
  const candidates = created.filter(result => result.pageId === targetPage);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motion = input.animate && !reduced.matches;
  const visible = input.points.filter(point => candidates.some(item => item.todoId === point.result.todoId));
  const layer = document.createElement("div");
  layer.className = "daylo-thought-flow-layer";
  layer.dataset.dayloThoughtFlowLayer = "";
  layer.setAttribute("aria-hidden", "true");
  const animations: Animation[] = [];
  const coveredRows = new Set<HTMLElement>();
  let cancelled = false;
  let aliases: { point: SourcePoint; clone: HTMLElement; source: HTMLElement; target: HTMLElement }[] = [];
  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    releaseMask?.();
    animations.forEach(animation => animation.cancel());
    reduced.removeEventListener("change", cleanup);
    window.removeEventListener("pagehide", cleanup);
    window.removeEventListener("popstate", cleanup);
    window.visualViewport?.removeEventListener("resize", cleanup);
    for (const row of coveredRows) row.removeAttribute("data-daylo-flow-pending");
    layer.remove();
    window.removeEventListener("pointerdown", cleanup, true);
    window.removeEventListener("resize", cleanup);
    document.removeEventListener("visibilitychange", cleanup);
    if (activeCleanup === cleanup) activeCleanup = null;
  };
  activeCleanup = cleanup;
  reduced.addEventListener("change", cleanup);
  window.addEventListener("pagehide", cleanup);

  if (motion && visible.length) {
    for (const point of visible) {
      const clone = document.createElement("div");
      clone.className = "daylo-thought-flight";
      Object.assign(clone.style, {
        left: `${point.rect.left}px`, top: `${point.rect.top}px`, width: `${point.rect.width}px`,
        ...point.style, lineHeight: `${point.rect.height}px`,
      });
      const source = makeSource(point);
      const target = document.createElement("span");
      target.className = "daylo-thought-flight-target";
      clone.append(source, target);
      layer.append(clone);
      aliases.push({ point, clone, source, target });
    }
    document.body.append(layer);
  }

  // 페이지를 여는 동작은 항상 실제 서버 결과에 기반한다. 대상 행이 없으면 모션만 건너뛴다.
  try {
    input.navigate();
    window.addEventListener("pointerdown", cleanup, true);
    document.addEventListener("visibilitychange", cleanup);
    let first = null as ReturnType<typeof findDestination>;
    const started = performance.now();
    while (!cancelled && isThoughtSessionCurrent(input.session) && performance.now() - started < 700) {
      first = candidates.length ? findDestination(candidates[0]) : null;
      if (first || !candidates.length) break;
      await nextFrame();
    }
    if (cancelled || !isThoughtSessionCurrent(input.session) || !first) return;
    // 새 페이지는 실제 목적지 면이 Flip과 같은 얕은 원근감을 갖고 도착한 뒤 원문이 착지한다.
    if (motion && input.record.mode === "new" && typeof first.page.animate === "function") {
      const arrival = first.page.animate([
        { transform: "perspective(900px) translateX(18px) rotateY(12deg) scale(.985)", transformOrigin: "right center" },
        { transform: "perspective(900px) translateX(0) rotateY(0deg) scale(1)", transformOrigin: "right center" },
      ], { duration: 210, easing: "cubic-bezier(.16,1,.3,1)" });
      animations.push(arrival);
      await Promise.race([arrival.finished.catch(() => undefined), wait(240)]);
      if (cancelled || !isThoughtSessionCurrent(input.session)) return;
    }
    first.row.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    await nextFrame();
    await nextFrame();
    if (cancelled || !isThoughtSessionCurrent(input.session)) return;
    window.addEventListener("resize", cleanup);
    window.addEventListener("popstate", cleanup);
    window.visualViewport?.addEventListener("resize", cleanup);

    // 실제 항목이 화면에 보이는 경우에만 비행시키고 나머지는 원래 리스트에 남긴다.
    aliases = aliases.filter(alias => {
      const destination = findDestination(alias.point.result);
      const rect = destination?.title.getBoundingClientRect();
      const list = destination?.row.closest("[data-daylo-task-list]");
      if (!destination || !rect || !visibleRect(rect, list?.getBoundingClientRect())) {
        alias.clone.remove();return false;
      }
      const { clone, source, target, point } = alias;
      if (typeof clone.animate !== "function") { clone.remove();return false; }
      const delay = Math.min(100, coveredRows.size * 30);
      const checkbox = destination.row.querySelector<HTMLElement>('[role="checkbox"]');
      target.textContent = destination.title.textContent;
      Object.assign(target.style, {
        ...readTextStyle(destination.title), width: `${rect.width}px`,
      });
      coveredRows.add(destination.row);
      destination.row.dataset.dayloFlowPending = "";
      animations.push(...animateFlowFlight({
        clone, source, target, checkbox, delay,
        dx: rect.left - point.rect.left, dy: rect.top - point.rect.top,
      }));
      return true;
    });
    releaseMask?.();
    if (aliases.length) await Promise.race([Promise.allSettled(animations.map(animation => animation.finished)), wait(560)]);
    if (!cancelled && isThoughtSessionCurrent(input.session)) first.row.focus({preventScroll:true});
  } finally {
    cleanup();
  }
}

useAuthStore.subscribe((next, previous) => {
  if (next.token !== previous.token || next.apiOrigin !== previous.apiOrigin || next.user?.id !== previous.user?.id) activeCleanup?.();
});
