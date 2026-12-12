import align from "../../../../mobile/assets/images/align.json";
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
        <AlignToggle />
      </button>
    </div>
  </>;
}

/** 아이콘 원화에서 배경을 빼고 구멍을 투명하게 남겨 프리셋의 버튼색을 그대로 드러낸다. */
function AlignToggle() {
  return (
    <svg viewBox="156 156 720 720" width="34" height="34" fill="currentColor" aria-hidden="true">
      <g className="align-fold">
        <path className="align-sheet" fillRule="evenodd" d={`${align.page} ${align.dot} ${align.line} ${align.curve}`} />
        <g className="align-cross">
          <rect x="206" y="484" width="620" height="64" rx="32" />
          <rect className="align-stem" x="484" y="206" width="64" height="620" rx="32" />
        </g>
      </g>
    </svg>
  );
}
