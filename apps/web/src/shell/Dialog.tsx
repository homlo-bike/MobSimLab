import { type ReactNode, useEffect, useId, useRef } from "react";
import { useI18n } from "../i18n/i18n";
import { CloseIcon } from "./icons";

/** Open dialogs, innermost last: Escape closes only the innermost one. */
const open: object[] = [];

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog: centred card on wider screens, bottom sheet on phones. Escape and the scrim close it,
 * focus moves in on open, stays inside while open, and returns to where it was on close. Escape works even when
 * focus has fallen out of the dialog (a clicked tab or button that was then removed leaves it on the page body).
 */
export function Dialog({
  title,
  subtitle,
  onClose,
  children,
  footer,
  actions,
  width = "max-w-xl",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Buttons shown in the header, before the close button. */
  actions?: ReactNode;
  width?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    const first =
      el?.querySelector<HTMLElement>("[data-autofocus]") ?? el?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const me = {};
    open.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== me) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      } else if (e.key === "Tab" && el) {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const [a, z] = [items[0], items[items.length - 1]];
        if (!a || !z) return;
        if (!el.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? z : a).focus();
        } else if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      open.splice(open.indexOf(me), 1);
      before?.focus?.();
    };
  }, []);

  return (
    // The window's height comes from the screen's visible height (dvh), not vh: on an iPhone vh counts the
    // height without Safari's toolbars, so a window sized in vh ran under the toolbar and its end could not be
    // reached. The window is at most as tall as this box, gaps included, so it never runs off the bottom. A browser
    // without dvh drops that height and keeps inset-0, the whole screen.
    <div className="fixed inset-0 z-50 flex h-dvh items-end justify-center pt-4 md:items-start md:p-6 md:pt-[8dvh]">
      <div className="absolute inset-0 bg-scrim/45" onClick={onClose} aria-hidden="true" />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        className={`relative flex max-h-full w-full ${width} flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl md:rounded-2xl md:pb-0`}
      >
        <div
          className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-slate-300 md:hidden"
          aria-hidden="true"
        />
        <div className="flex shrink-0 items-start gap-3 px-5 pt-4 md:px-7 md:pt-6">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-t`} className="text-xl font-semibold tracking-tight">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="-mt-1 flex items-center gap-1">{actions}</div>}
          <button
            type="button"
            className="icon-btn -mt-1 -me-2"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
        {/* flex-auto, not flex-1: Safari sizes a 0% basis in a column with only a max height to its content,
            which cut the end of a long window off instead of letting it scroll. */}
        <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain px-5 pt-3 pb-5 md:px-7">
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-3 md:px-7">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
