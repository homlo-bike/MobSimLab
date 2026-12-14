import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** How long the pointer rests on an icon button before its label shows (docs/ui-standard.md §3). */
export const HOVER_DELAY_MS = 2000;

/** The label an icon button shows: `data-hover-label` when the hover text adds a shortcut, else its aria-label. */
function labelOf(el: HTMLElement): string {
  return (el.dataset.hoverLabel ?? el.getAttribute("aria-label") ?? "").trim();
}

function iconButtonAt(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element
    ? node.closest<HTMLElement>(".icon-btn, [role='tab'][data-hover-label]")
    : null;
}

function focusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

/**
 * The hover label of every icon button (`.icon-btn`) in the app, and of a tab that says why it is disabled, mounted once. It shows the button's label after
 * the pointer rests on it for 2 seconds, and at once when the button gets keyboard focus. It hides when the pointer
 * leaves, on a click, on Escape and on scroll. Screen readers already hear the aria-label, so the label is hidden
 * from them. Touch does not show it.
 */
export function HoverLabel() {
  const [shown, setShown] = useState<{ text: string; anchor: DOMRect } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let target: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(timer);
      target = null;
      setShown(null);
    };
    const show = (el: HTMLElement) => {
      const text = labelOf(el);
      if (text && el.isConnected) setShown({ text, anchor: el.getBoundingClientRect() });
    };
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = iconButtonAt(e.target);
      if (!el || el === target) return;
      hide();
      target = el;
      timer = setTimeout(() => show(el), HOVER_DELAY_MS);
    };
    const onOut = (e: PointerEvent) => {
      if (!target) return;
      if (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)) return;
      if (document.activeElement === target && focusVisible(target)) return;
      hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = iconButtonAt(e.target);
      if (!el || !focusVisible(el)) return;
      clearTimeout(timer);
      target = el;
      show(el);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (target && e.target === target) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  // Below the button, centred and kept inside the viewport; above it when there is no room below.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !shown) return;
    const { anchor } = shown;
    const r = el.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(anchor.left + anchor.width / 2 - r.width / 2, window.innerWidth - r.width - 8),
    );
    const below = anchor.bottom + 6;
    el.style.left = `${left}px`;
    el.style.top = `${below + r.height > window.innerHeight - 8 ? Math.max(8, anchor.top - r.height - 6) : below}px`;
    el.style.visibility = "visible";
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      ref={box}
      aria-hidden="true"
      data-testid="hover-label"
      className="pointer-events-none fixed z-[80] max-w-xs rounded-md bg-slate-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-white shadow-md"
      style={{ visibility: "hidden", left: 0, top: 0 }}
    >
      {shown.text}
    </div>
  );
}
