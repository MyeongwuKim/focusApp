import { closestCenter, DndContext, type DragEndEvent, type Modifier } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FiCheck, FiClock, FiPlay, FiSquare, FiPlus, FiTrash2, FiX, FiCompass, FiSun } from "react-icons/fi";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { useSortableSensors } from "../../hooks/useSortableSensors";
import { reorderStringIdsByDrag } from "../../utils/dnd";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import "./pageManager.css";

type Preview = {
  id: string;
  todos: { id: string; label: string; done: boolean }[];
};

type Props = {
  pages: Preview[];
  currentId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onClose: () => void;
  onReorder: (ids: string[]) => void;
  onDelete?: () => void;
  onRest?: () => void;
  onBrief?: () => void;
  onSuggest?: () => void;
  flow: {
    active: boolean;
    canStart: boolean;
    onOpen: () => void;
    onStop: () => void;
  };
  restMinutes: number;
};

const horizontalOnly: Modifier = ({ transform }) => ({ ...transform, y: 0 });

/** 탭과 Enter는 페이지를 열고, 길게 누르거나 스페이스를 누르면 정렬을 시작한다. */
function PagePreview({ page, number, current, sortable, busy, onSelect }: {
  page: Preview; number: number; current: boolean; sortable: boolean;
} & Pick<Props, "busy" | "onSelect">) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.id, disabled: !sortable || busy,
  });
  const done = page.todos.filter(todo => todo.done).length;
  const countId = useId();
  return (
    <button ref={setNodeRef} type="button" className="page-preview"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...(sortable && attributes)} {...listeners}
      aria-label={`${number}페이지로 이동`} aria-current={current ? "page" : undefined}
      aria-describedby={sortable ? `${countId} ${attributes["aria-describedby"]}` : countId}
      data-dragging={isDragging} aria-disabled={busy}
      onKeyDown={event => {
        if (event.key !== "Enter") listeners?.onKeyDown?.(event);
      }}
      onClick={() => { if (!busy) onSelect(page.id); }}>
      <span className="page-preview-head">
        <strong>{String(number).padStart(2, "0")}</strong>
        <span aria-hidden>{done}/{page.todos.length}</span>
        <span className="sr-only" id={countId}>{page.todos.length ? `할 일 ${page.todos.length}개 중 ${done}개 완료` : "빈 페이지"}</span>
      </span>
      {!page.todos.length && <span className="page-preview-empty">빈 페이지</span>}
      {page.todos.slice(0, 3).map(todo =>
        <span key={todo.id} className="page-preview-row" data-done={todo.done}>
          <span>{todo.done && <FiCheck aria-hidden />}</span>
          <span>{todo.label}</span>
        </span>
      )}
      {page.todos.length > 3 && <span className="page-preview-more">외 {page.todos.length - 3}개</span>}
    </button>
  );
}

/** 현재 날짜의 페이지 미리보기를 보여 주고 저장과 화면 이동은 홈에 위임한다. */
export function PageManager({ pages, currentId, busy, onSelect, onCreate, onClose, onReorder, onDelete, onRest, onSuggest, onBrief, restMinutes, flow }: Props) {
  const ids = pages.map(page => page.id);
  const sensors = useSortableSensors();
  const origin = useRef<string[] | null>(null);
  const panel = useDialogFocus("page-manager", true, () => {
    // 정렬 중 Escape는 드래그만 취소한다.
    if (!origin.current) onClose();
  });
  const currentIndex = ids.indexOf(currentId);
  useLayoutEffect(() => {
    panel.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [currentId, currentIndex, panel]);

  function drop({ active, over }: DragEndEvent) {
    const before = origin.current;
    origin.current = null;
    // 정렬 도중 다른 장이 추가·삭제되면 이전 순서로 덮어쓰지 않는다.
    if (!over || busy || before?.length !== ids.length || before.some((id, i) => id !== ids[i])) return;
    const next = reorderStringIdsByDrag(ids, String(active.id), String(over.id));
    if (next !== ids) onReorder(next);
  }

  return createPortal(
    <div className="action-sheet-overlay" onClick={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="페이지 관리" tabIndex={-1}
        className="action-sheet-panel page-manager" aria-busy={busy}>
        <div className="action-sheet-panel__handle" aria-hidden />
        <header className="action-sheet-panel__header">
          <h2>페이지 관리</h2>
          <button type="button" aria-label="닫기" onClick={onClose}><FiX /></button>
        </header>
        {pages.length > 1 && <p>길게 눌러 순서를 바꿀 수 있어요.</p>}
        <DndContext sensors={sensors} modifiers={[horizontalOnly]} collisionDetection={closestCenter}
          onDragStart={() => { origin.current = ids; requestDayloHaptic("selection"); }}
          onDragCancel={() => { origin.current = null; }}
          onDragEnd={drop}
          accessibility={{
            screenReaderInstructions: { draggable: "Enter로 페이지를 엽니다. 스페이스로 정렬을 시작하고 좌우 방향키로 옮긴 뒤 스페이스로 놓거나 Escape로 취소하세요." },
            announcements: {
              onDragStart: () => "페이지 순서 변경을 시작합니다.",
              onDragOver: ({ over }) => over ? `${ids.indexOf(String(over.id)) + 1}번째 위치` : undefined,
              onDragEnd: () => "페이지를 놓았습니다.",
              onDragCancel: () => "순서 변경을 취소했습니다.",
            },
          }}>
          <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
            <div className="page-manager-strip">
              {pages.map((page, i) => <PagePreview key={page.id} page={page} current={page.id === currentId}
                number={i + 1} sortable={pages.length > 1} busy={busy} onSelect={onSelect} />)}
            </div>
          </SortableContext>
        </DndContext>
        <button type="button" className="action-sheet-panel__item" disabled={busy || (!flow.active && !flow.canStart)}
          onClick={flow.onOpen}>
          <span className="action-sheet-panel__item-label"><FiPlay aria-hidden />
            {flow.active ? "실행 중인 페이지로 돌아가기" : "페이지 실행하기"}
          </span>
        </button>
        {flow.active && <button type="button" className="action-sheet-panel__item" disabled={busy} onClick={flow.onStop}>
          <span className="action-sheet-panel__item-label"><FiSquare aria-hidden />실행 종료</span>
        </button>}
        <button type="button" className="page-manager-create" disabled={busy} onClick={onCreate}>
          <FiPlus aria-hidden />새 페이지
        </button>
        {onBrief && <button type="button" className="action-sheet-panel__item" aria-haspopup="dialog" disabled={busy} onClick={onBrief}>
          <span className="action-sheet-panel__item-label"><FiSun aria-hidden />핍의 아침 브리핑</span>
        </button>}
        {onSuggest && <button type="button" className="action-sheet-panel__item" aria-haspopup="dialog" disabled={busy} onClick={onSuggest}>
          <span className="action-sheet-panel__item-label"><FiCompass aria-hidden />지금 뭐 하지?</span>
        </button>}
        {onRest && <button type="button" className="action-sheet-panel__item" disabled={busy} onClick={onRest}>
          <span className="action-sheet-panel__item-label"><FiClock aria-hidden />휴식 시작
            {restMinutes > 0 && <small>오늘 {restMinutes}분 기록</small>}
          </span>
        </button>}
        {onDelete && <button type="button" className="action-sheet-panel__item" data-tone="danger" disabled={busy} onClick={onDelete}>
          <span className="action-sheet-panel__item-label"><FiTrash2 aria-hidden />{String(currentIndex + 1).padStart(2, "0")} 페이지 삭제</span>
        </button>}
      </section>
    </div>,
    document.body,
  );
}
