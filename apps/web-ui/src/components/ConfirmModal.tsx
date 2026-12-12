import { Button } from "./ui/Button";
import { useConfirmStore } from "../stores";
import { useDialogFocus } from "../hooks/useDialogFocus";

function toneVariant(tone: "primary" | "neutral" | "danger" = "neutral") {
  if (tone === "primary") {
    return "primary";
  }
  if (tone === "danger") {
    return "error";
  }
  return "ghost";
}

export function ConfirmModal() {
  const active = useConfirmStore((state) => state.active);
  const closeWithResult = useConfirmStore((state) => state.closeWithResult);
  const completeClose = useConfirmStore((state) => state.completeClose);
  const panelRef = useDialogFocus(active?.id, Boolean(active?.closeOnBackdrop), closeWithResult);

  if (!active) {
    return null;
  }

  return (
    <div
      className={[
        "confirm-overlay",
        active.closing ? "confirm-overlay--leaving" : "",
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
          "confirm-modal",
          active.closing ? "confirm-modal--leaving" : "",
        ].join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={active.title}
        onAnimationEnd={(event) => {
          if (event.currentTarget !== event.target) {
            return;
          }
          if (active.closing) {
            completeClose();
          }
        }}
      >
        <h2 className="confirm-modal__title">{active.title}</h2>
        {active.message ? (
          <p className="confirm-modal__message">{active.message}</p>
        ) : null}
        <div className="confirm-modal__actions">
          {active.buttons.map((button, index) => (
            <Button
              key={`${button.label}-${index}`}
              variant={toneVariant(button.tone)}
              data-tone={button.tone ?? "neutral"}
              className="confirm-modal__button"
              onClick={() => closeWithResult(button.value ?? button.label)}
            >
              {button.label}
            </Button>
          ))}
        </div>
      </section>
    </div>
  );
}
