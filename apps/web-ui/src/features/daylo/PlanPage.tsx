import { useLayoutEffect, useRef, useState } from "react";
import { FiCheck, FiChevronLeft, FiEdit2, FiInfo, FiX } from "react-icons/fi";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { formatDateKey } from "../../utils/holidays";
import { shiftDateKey } from "../calendar/utils/date";
import type { CarrySelection } from "./CarryForm";
import { PlanDate, PlanPreview, type PlanSnapshot } from "./PlanPreview";
import "./plan.css";

type Suggestion = { id: string; todoId: string; title: string };
type Props = {
  dateKey: string;
  todos: Pick<DailyLogTodo, "id" | "content" | "scheduledStartAt">[];
  suggestions: Suggestion[];
  onClose: () => void;
  disabled: boolean;
  error: boolean;
  onCarry: (selection: CarrySelection & { suggestions: { id: string; title: string }[] }) => void;
};

function PlanChoice({ title, checked, disabled, toggle, source }: {
  title: string;
  checked: boolean;
  disabled: boolean;
  source?: string;
  toggle: () => void;
}) {
  return <label className="plan-choice">
    <span className="daylo-carry-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={toggle} />
      <FiCheck aria-hidden="true" />
    </span>
    <span>{title}{source && <small className="plan-source">원본 · {source}</small>}</span>
  </label>;
}

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
}

/** 추천 제목 수정과 제외는 이 계획에만 적용한다. 원본을 고르면 같은 할 일에서 파생된 추천은 함께 넘길 수 없다. */
export function PlanPage({ dateKey, todos, suggestions, onClose, disabled, error, onCarry }: Props) {
  const targetDateKey = shiftDateKey(dateKey, 1);
  const when = dateKey === formatDateKey(new Date()) ? "내일" : "다음 날";
  const [originals, setOriginals] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, string | null>>({});
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [preview, setPreview] = useState<PlanSnapshot | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const options = suggestions
    .filter(item => edits[item.id] !== null && todos.some(todo => todo.id === item.todoId))
    .map(item => ({ ...item, title: edits[item.id] ?? item.title }));
  const multipleSources = new Set(suggestions.map(item => item.todoId)).size > 1;
  const selected = options.filter(item => picked.includes(item.id));
  const remaining = todos.filter(item => originals.includes(item.id));
  const count = remaining.length + selected.length;
  const locked = disabled || !!editing;

  useLayoutEffect(() => {
    if (preview) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [preview]);

  if (preview) return <PlanPreview snapshot={preview} disabled={disabled} error={error}
    onClose={() => setPreview(null)} onCarry={onCarry} />;

  return <dialog className="daylo-plan" ref={dialog} aria-label={when + "의 계획"}
    onCancel={e => { e.preventDefault(); if (editing) setEditing(null); else onClose(); }}>
    <header className="daylo-overlay-header">
      <button className="daylo-icon-button" aria-label="뒤로 가기" onClick={onClose}><FiChevronLeft /></button>
      <h1>{when}의 계획</h1>
    </header>
    <div className="plan-scroll">
      <PlanDate date={targetDateKey} />
      <section>
        <h2>추천 할 일 <small><span aria-hidden="true">✦</span> AI 제안</small></h2>
        {options.length === 0 && <p>남은 추천이 없어요.</p>}
        {options.map(item => editing?.id === item.id
          ? <form key={item.id} className="plan-row" onSubmit={e => {
            e.preventDefault();
            const title = editing.title.trim();
            if (title) { setEdits({ ...edits, [item.id]: title }); setEditing(null); }
          }}>
            <input aria-label="추천 제목" maxLength={120} autoFocus value={editing.title}
              onChange={e => setEditing({ id: item.id, title: e.target.value })}
              onKeyDown={e => { if (e.nativeEvent.isComposing && e.key === "Enter") e.preventDefault(); }} />
            <button className="daylo-icon-button" aria-label="수정 완료" disabled={!editing.title.trim()}><FiCheck /></button>
            <button className="daylo-icon-button" type="button" aria-label="수정 취소" onClick={() => setEditing(null)}><FiX /></button>
          </form>
          : <div key={item.id} className="plan-row">
            <PlanChoice title={item.title} source={multipleSources ? todos.find(todo => todo.id === item.todoId)?.content : undefined} checked={picked.includes(item.id)} disabled={locked || originals.includes(item.todoId)}
              toggle={() => setPicked(toggleId(picked, item.id))} />
            <button className="daylo-icon-button" aria-label={item.title + " 제목 수정"} disabled={locked}
              onClick={() => setEditing({ id: item.id, title: item.title })}><FiEdit2 /></button>
            <button className="daylo-icon-button" aria-label={item.title + " 제외"} disabled={locked}
              onClick={() => { setEdits({ ...edits, [item.id]: null }); setPicked(picked.filter(id => id !== item.id)); }}><FiX /></button>
          </div>)}
      </section>
      <section>
        <h2>그대로 넘길 할 일</h2>
        {todos.map(item => <PlanChoice key={item.id} title={item.content} checked={originals.includes(item.id)}
          disabled={locked || selected.some(option => option.todoId === item.id)}
          toggle={() => setOriginals(toggleId(originals, item.id))} />)}
      </section>
      <p className="plan-hint"><FiInfo aria-hidden="true" />같은 할 일은 추천과 원본 중 하나만 선택할 수 있어요.</p>
    </div>
    <footer>
      <button className="daylo-primary-button" aria-haspopup="dialog" disabled={locked || !count || selected.length > 20}
        onClick={() => setPreview({
          targetDateKey, todos: remaining,
          suggestions: selected.map(({ id, title }) => ({ id, title })),
        })}>{count}개 {when}에 추가하기</button>
    </footer>
  </dialog>;
}
