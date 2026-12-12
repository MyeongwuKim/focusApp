import type { DragStartEvent } from "@dnd-kit/core";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { requestDayloHaptic } from "../../utils/nativeBridge";

type Point = { clientX: number; clientY: number };
type Options = {
  stage: RefObject<HTMLDivElement | null>;
  ids: string[];
  index: number;
  total: number;
  scope: string;
  onMove: (ids: string[], target: number, before: string | null) => Promise<boolean>;
};

type Drag = {
  id: string;
  ids: string[];
  touchId?: number;
  start: Point;
  moved: boolean;
  page: number;
  direction: 1 | -1;
  button: number | null;
  before: string | null;
  inside: boolean;
  edge: number;
  timer?: number;
  frame?: number;
};

function contains(rect: DOMRect, {clientX:x,clientY:y}: Point) {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** 드래그 중에는 실제 경로를 바꾸지 않는다. 출발 행과 첫 손가락을 유지한 채 목적지만 미리 보여 준다. */
export function useTaskMove({ stage, ids, index, total, scope, onMove }: Options) {
  const live = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const stop = useCallback(() => {
    const d = live.current;
    if (d?.timer != null) clearTimeout(d.timer);
    if (d?.frame != null) cancelAnimationFrame(d.frame);
    live.current = null;
    setDrag(null);
  }, []);
  const clear = useCallback(() => {
    stop();
    setSelected([]);
  }, [stop]);
  useLayoutEffect(() => {
    clear();
    return stop;
  }, [scope, clear, stop]);

  function toggle(id: string) {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    requestDayloHaptic("selection");
  }

  function start({active, activatorEvent}: DragStartEvent) {
    if (activatorEvent instanceof KeyboardEvent) return;
    const touch = "touches" in activatorEvent ? (activatorEvent as TouchEvent).touches[0] : undefined;
    const id = String(active.id);
    const d: Drag = {
      id, ids: ids.filter(x => selected.includes(x) || x === id), touchId: touch?.identifier,
      start: touch ?? activatorEvent as MouseEvent, moved: false, page: index, direction: 1,
      button: null, before: null, inside: true, edge: 0,
    };
    live.current = d;
    setDrag({...d});
  }

  // 두 번째 손가락이 떨어질 때 TouchSensor가 첫 드래그까지 종료하지 않도록 구분한다.
  const dragging = !!drag;
  useLayoutEffect(() => {
    const d = live.current;
    const area = stage.current;
    if (!dragging || !d || !area) return;
    const home = area.closest(".daylo-home")!;
    let point = d.start;
    function update(p: Point) {
      if (!d || !area || live.current !== d) return;
      point = p;
      if (!d.moved && Math.hypot(p.clientX-d.start.clientX,p.clientY-d.start.clientY) < 7) return;
      d.moved = true;
      const rect = area.getBoundingClientRect();
      const prev = [d.button,d.before,d.edge,d.inside];
      const target = document.elementFromPoint(p.clientX,p.clientY)?.closest<HTMLElement>("[data-move-index]");
      d.button = target && home.contains(target) ? Number(target.dataset.moveIndex) : null;
      d.inside = contains(rect,p);
      const inBand = p.clientY >= rect.top && p.clientY <= rect.bottom && p.clientX >= rect.left-32 && p.clientX <= rect.right+32;
      const edge = !inBand ? 0 : p.clientX < rect.left+18 ? -1 : p.clientX > rect.right-18 ? 1 : 0;
      if (edge !== d.edge) {
        clearTimeout(d.timer);
        d.edge = edge;
        const next = d.page + edge;
        if (edge && next >= 0 && next <= total) {
          requestDayloHaptic("selection");
          d.timer = window.setTimeout(() => {
            if (live.current !== d) return;
            d.page = next;
            d.direction = edge;
            d.before = null;
            setDrag({...d});
            requestDayloHaptic("selection");
            d.frame = requestAnimationFrame(() => update(point));
          },450);
        }
      }
      const strip = home.querySelector<HTMLElement>(".daylo-move-pages");
      if (strip && contains(strip.getBoundingClientRect(), p)) {
        const bounds = strip.getBoundingClientRect();
        const previous = strip.scrollLeft;
        if (p.clientX < bounds.left+14) strip.scrollLeft -= 4;
        else if (p.clientX > bounds.right-14) strip.scrollLeft += 4;
        if (previous !== strip.scrollLeft) {
          if (d.frame != null) cancelAnimationFrame(d.frame);
          d.frame = requestAnimationFrame(() => update(point));
        }
      }
      const list = home.querySelector<HTMLElement>(".daylo-move-preview .daylo-task-list");
      if (list && d.page !== index && d.button == null) {
        const row = [...list.querySelectorAll<HTMLElement>("[data-move-row]")].find(el => {
          const box = el.getBoundingClientRect();
          return p.clientY < box.top + box.height/2;
        });
        d.before = row?.dataset.moveRow ?? null;
        const box = list.getBoundingClientRect();
        const step = p.clientY < box.top+28 ? -6 : p.clientY > box.bottom-28 ? 6 : 0;
        if (step && d.inside) {
          const top = list.scrollTop;
          list.scrollTop += step;
          if (top !== list.scrollTop) {
            if (d.frame != null) cancelAnimationFrame(d.frame);
            d.frame = requestAnimationFrame(() => update(point));
          }
        }
      }
      if (prev[0] !== d.button || prev[1] !== d.before || prev[2] !== d.edge || prev[3] !== d.inside) setDrag({...d});
    }
    function touch(e: TouchEvent) {
      if (!d || d.touchId == null || live.current !== d) return;
      const first = Array.from(e.changedTouches).find(t => t.identifier === d.touchId);
      if (first) {
        if (e.type === "touchmove" || e.type === "touchend") update(first);
        return;
      }
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (e.type !== "touchstart" || d.page !== index) return;
      const t = e.changedTouches[0];
      const row = document.elementFromPoint(t.clientX,t.clientY)?.closest<HTMLElement>("[data-daylo-todo-id]");
      const id = row?.dataset.dayloTodoId;
      if (row && area?.contains(row) && id && ids.includes(id) && !d.ids.includes(id)) {
        d.ids = ids.filter(x => d.ids.includes(x) || x === id);
        setDrag({...d});
        requestDayloHaptic("selection");
      }
    }
    const events = ["touchstart","touchmove","touchend"] as const;
    for (const name of events) window.addEventListener(name,touch,{capture:true,passive:false});
    if (d.touchId == null) {
      window.addEventListener("mousemove", update, true);
      window.addEventListener("mouseup", update, true);
    }
    return () => {
      for (const name of events) window.removeEventListener(name,touch,true);
      window.removeEventListener("mousemove",update,true);
      window.removeEventListener("mouseup",update,true);
    };
  },[dragging,ids,index,total,stage]);

  async function send(group: string[], target: number, before: string | null) {
    if (target === index || busy || !group.length) return;
    setSelected(group);
    setBusy(true);
    try {
      if (await onMove(group,target,before)) setSelected([]);
    } finally {
      setBusy(false);
    }
  }

  /** 페이지 이동은 여기서 확정하고, 같은 페이지의 정렬만 기존 sortable 경로에 돌려준다. */
  function finish() {
    const d = live.current;
    stop();
    if (!d) return null;
    if (!d.moved) {
      setSelected(d.ids);
      return [];
    }
    if (d.button != null || d.page !== index) {
      if (d.button != null || d.inside || d.edge) void send(d.ids,d.button ?? d.page,d.button != null ? null : d.before);
      return [];
    }
    return d.inside ? d.ids : [];
  }
  return { drag, selected, busy, toggle, start, finish, stop, clear, send, group: drag?.ids ?? selected };
}
