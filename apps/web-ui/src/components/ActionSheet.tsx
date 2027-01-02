import { FiX } from "react-icons/fi";
import { useEffect } from "react";
import { useActionSheetStore } from "../stores";
import { useDialogFocus } from "../hooks/useDialogFocus";

export function ActionSheet() {
  const active = useActionSheetStore((state) => state.active);
  const closeWithResult = useActionSheetStore((state) => state.closeWithResult);
  const completeClose = useActionSheetStore((state) => state.completeClose);
  const panelRef = useDialogFocus(active?.id, Boolean(active?.closeOnBackdrop), closeWithResult);

  useEffect(() => {
    if (!active?.closing) {
      return;
    }
    const timer = window.setTimeout(() => {
      completeClose();
    }, 260);
    return () => window.clearTimeout(timer);
  }, [active?.closing, completeClose]);

  if (!active) {
    return null;
  }

  return (
    <div
      className={[
        "action-sheet-overlay",
        active.closing ? "action-sheet-overlay--leaving" : "",
      ].join(" ")}
      onPointerDown={(event) => {
        if (!active.closeOnBackdrop) {
          return;
        }
        if (event.target === event.currentTarget) {
          closeWithResult(null);
        }
      }}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        className={[
          "action-sheet-panel",
          active.closing ? "action-sheet-panel--leaving" : "",
        ].join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={active.title || "작업 메뉴"}
        onTransitionEnd={(event) => {
          if (event.currentTarget !== event.target) {
            return;
          }
          if (active.closing) {
            completeClose();
          }
        }}
      >
        <div className="action-sheet-panel__handle" />
        {active.title ? (
          <header className="action-sheet-panel__header">
            <h2 className="action-sheet-panel__title">{active.title}</h2>
            {active.closeOnBackdrop && (
              <button type="button" aria-label="닫기" onClick={() => closeWithResult(null)}>
                <FiX aria-hidden />
              </button>
            )}
          </header>
        ) : null}
        {active.message ? (
          <p className="action-sheet-panel__message">{active.message}</p>
        ) : null}
        <div className="action-sheet-panel__items">
          {active.items.map((item, index) => (
            <button
              key={`${item.label}-${index}`}
              type="button"
              disabled={item.disabled}
              data-group-start={item.startsGroup || undefined}
              data-tone={item.tone ?? "default"}
              className="action-sheet-panel__item"
              onClick={() => closeWithResult(item.value ?? item.label)}
            >
              <div className="action-sheet-panel__item-label">
                {item.icon ? <span className="action-sheet-panel__item-icon">{item.icon}</span> : null}
                <span>{item.label}</span>
              </div>
              {item.description ? (
                <p className="action-sheet-panel__item-description">{item.description}</p>
              ) : null}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
