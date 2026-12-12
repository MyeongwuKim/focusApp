import { closestCenter, DndContext, DragOverlay, type DragEndEvent, type CollisionDetection, type Modifier } from "@dnd-kit/core";
import { createPortal } from "react-dom";
import { DayloMoveStack } from "./DayloMoveUI";
import type { useTaskMove } from "./useTaskMove";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useRef, useState, type ReactNode } from "react";
import { useSortableSensors } from "../../hooks/useSortableSensors";
import { reorderStringIdsByDrag } from "../../utils/dnd";
import { requestDayloHaptic } from "../../utils/nativeBridge";

// 위로 띄운 묶음의 그림자 대신 실제 손가락이 가리키는 행을 정렬 기준으로 삼는다.
const rowCollision: CollisionDetection = args => {
  const point = args.pointerCoordinates;
  if (!point) return closestCenter(args);
  const row = args.droppableContainers.find(({id}) => {
    const rect = args.droppableRects.get(id);
    return rect && point.y >= rect.top && point.y < rect.bottom;
  });
  return row ? [{id:row.id}] : closestCenter(args);
};

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

// 손가락 아래의 삽입선과 목적지 번호를 가리지 않고 가장자리에서도 묶음 개수를 유지한다.
const liftStack: Modifier = ({ transform, activeNodeRect: row, windowRect: screen }) => {
  if (!row || !screen) return transform;
  return {
    ...transform,
    x: Math.max(12 - row.left, Math.min(screen.width - row.right - 12, transform.x)),
    y: Math.max(12 - row.top, transform.y - 78),
  };
};

type Props = {
  ids: string[];
  move: ReturnType<typeof useTaskMove>;
  label: string;
  onStart: () => void;
  onSave: (ids: string[]) => Promise<unknown>;
  children: (id: string) => ReactNode;
};

/** 페이지 이동과 내부 정렬을 분리한다. 내부 정렬은 저장 중 놓은 순서를 유지하고 응답 후 서버 순서로 복귀한다. */
export function DayloTaskOrder({ ids, move, label, onStart, onSave, children }: Props) {
  const sensors = useSortableSensors("taskList");
  const origin = useRef<string[]>([]);
  const [pending, setPending] = useState<string[] | null>(null);
  const order = pending && pending.length === ids.length && ids.every(id => pending.includes(id)) ? pending : ids;

  async function drop({ active, over, activatorEvent }: DragEndEvent) {
    const group = move.finish();
    if (activatorEvent instanceof KeyboardEvent ? move.selected.length > 0 : !group?.length) return;
    if (!over || pending || ids.length !== origin.current.length || ids.some((id, i) => id !== origin.current[i])) return;
    const target = String(over.id);
    if (group?.includes(target)) return;
    let next = reorderStringIdsByDrag(ids, String(active.id), target);
    if (group && group.length > 1 && next !== ids) {
      next = ids.filter(id => !group.includes(id));
      const after = ids.indexOf(target) > ids.indexOf(String(active.id));
      next.splice(next.indexOf(target) + Number(after), 0, ...group);
    }
    if (next === ids) return;
    setPending(next);
    try {
      if (await onSave(next)) move.clear();
    } finally {
      setPending(null);
    }
  }

  return (
    <DndContext sensors={sensors} collisionDetection={rowCollision} modifiers={move.drag ? [] : [verticalOnly]} autoScroll={!move.drag || (move.drag.button == null && move.drag.inside && !move.drag.edge)}
      onDragCancel={move.stop}
      onDragStart={event => {
        move.start(event);
        origin.current = ids;
        onStart();
        requestDayloHaptic("selection");
      }}
      onDragEnd={drop}
      accessibility={{
        screenReaderInstructions: { draggable: "Enter로 메뉴를 열거나 스페이스로 정렬을 시작하세요. 위아래 방향키로 이동하고 스페이스로 놓거나 Escape로 취소하세요." },
        announcements: {
          onDragStart: () => "순서 변경을 시작합니다.",
          onDragOver: ({ over }) => over ? `${ids.indexOf(String(over.id)) + 1}번째 위치` : undefined,
          onDragEnd: () => "순서 변경을 마쳤습니다.",
          onDragCancel: () => "순서 변경을 취소했습니다.",
        },
      }}>
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        {order.map(children)}
      </SortableContext>
      {move.drag && createPortal(
        <DragOverlay modifiers={[liftStack]} dropAnimation={null} style={{pointerEvents:"none"}} zIndex={48}>
          <DayloMoveStack label={label} count={move.group.length} />
        </DragOverlay>,
        document.querySelector(".daylo-root") ?? document.body
      )}
    </DndContext>
  );
}
