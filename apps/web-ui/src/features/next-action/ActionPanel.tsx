import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { FiX } from "react-icons/fi";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { useSheetViewport } from "../../hooks/useSheetViewport";
import "./nextAction.css";

/** 페이지 관리와 같은 시트에 한 번에 한 가지 선택이나 메모만 표시한다. */
export function ActionPanel({ title, close, children, busy = false }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean;
}) {
  const panel = useDialogFocus(title, !busy, close);
  useSheetViewport(panel);
  return createPortal(
    <div className="action-sheet-overlay" onClick={event => {
      if (!busy && event.target === event.currentTarget) close();
    }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        aria-busy={busy} className="action-sheet-panel next-panel"
        onKeyDown={event => { if (event.nativeEvent.isComposing) event.stopPropagation(); }}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="daylo-icon-button" disabled={busy} aria-label="닫기" onClick={close}>
            <FiX aria-hidden />
          </button>
        </header>
        {children}
      </section>
    </div>, document.body,
  );
}
