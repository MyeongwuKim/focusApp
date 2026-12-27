import { DayloPip } from "./DayloPip";
import { usePipReaction } from "./pipReaction";
import { usePipExpression } from "./usePipExpression";
import type { DailyLogPayload } from "../../api/dailyLogApi";
import { useEffect, useRef } from "react";
import { FiActivity, FiBookmark, FiEdit3, FiSettings } from "react-icons/fi";
import { useDailyLogQuery } from "../../queries";
import { resolveDayloPage, VIRTUAL_PAGE_ID } from "./pageModel";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { formatDateKey } from "../../utils/holidays";
import { requestDayloHaptic } from "../../utils/nativeBridge";

/** 홈에서만 표시하는 기본 탐색 버튼. 열린 메뉴를 닫거나 선택하면 원래 페이지를 보존한다. */
export function DayloPopMenu({ open, dateSearch }: { open: boolean; dateSearch: string }) {
  const { openMenu, closeMenu, goPage } = useAppNavigation();
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => { if (open) { first.current?.focus(); } else if (wasOpen.current) { trigger.current?.focus(); } wasOpen.current = open; }, [open]);
  useEffect(() => { if (!open) return; const handler = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); closeMenu(); } }; window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler) }, [open, closeMenu]);
  const params = new URLSearchParams(dateSearch);
  const date = params.get("date") ?? formatDateKey(new Date());
  const { dailyLogByDateQuery } = useDailyLogQuery({ dateKey: date });
  const activePage = resolveDayloPage(dailyLogByDateQuery.data, dateSearch).page.id;
  const page = activePage === VIRTUAL_PAGE_ID ? null : activePage;
  const menu = [{ title: "설정", icon: FiSettings, path: "/settings" }, { title: "활동 기록", icon: FiActivity, path: "/stats" }, { title: "나중에", icon: FiBookmark, path: "/later" }, { title: "Thinking Space", icon: FiEdit3, path: "/thinking-space" }];
  function toggle() { if (open) { closeMenu(); } else { requestDayloHaptic("pop"); openMenu(); } }
  return <>
    <div className={`daylo-pop-scrim ${open ? "is-open" : ""}`} aria-hidden="true" onClick={closeMenu} />
    <div className={`daylo-pop ${open ? "is-open" : ""}`}>
      <nav id="daylo-pop-navigation" className="daylo-pop-list" aria-label="Daylo 메뉴" inert={!open}>
        {menu.map((item, index) => <button key={item.path} ref={index === menu.length - 1 ? first : undefined} className="daylo-pop-item" style={{ "--pop-index": menu.length - 1 - index, "--pop-close-index": index } as React.CSSProperties} onClick={() => { requestDayloHaptic("selection"); goPage(item.path, { query: { date, ...(page ? { page } : {}) } }); }}><span>{item.title}</span><item.icon size={21} /></button>)}
      </nav>
      <button ref={trigger} className="daylo-pop-trigger" aria-expanded={open} aria-controls="daylo-pop-navigation" aria-label={open ? "메뉴 닫기" : "메뉴 열기"} onClick={toggle}>
        <PipToggle key={date} date={date} log={dailyLogByDateQuery.data} />
      </button>
    </div>
  </>;
}

/** 날짜가 바뀌면 이전 체크 표정을 지우되 메뉴 버튼의 키보드 포커스는 유지한다. */
function PipToggle({ date, log }: { date: string; log?: DailyLogPayload | null }) {
  const expression = usePipExpression(log, date);
  const reaction = usePipReaction(date);
  const bow = reaction === "goodnight" && expression === "happy";
  return <DayloPip expression={reaction === "organized" ? "happy" : expression}
    className={bow ? "pip-bow" : undefined} toggle />;
}
