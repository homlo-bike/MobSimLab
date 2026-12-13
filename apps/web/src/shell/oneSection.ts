import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One section open at a time under a list of rows (a row's changes, its settings, a question before removing it),
 * the way the windows of the app open them:
 * - a row's button opens its section and closes whichever was open; the same button closes it again;
 * - clicking empty space or text leaves the section open;
 * - clicking any other button outside the open section closes it (and that button still does what it does).
 * Buttons that open sections carry `data-section-toggle`, so they switch sections instead of only closing.
 * Output: the open section's key, `toggle(key)`, `close()`, and `ref` to put on the open section's element.
 */
export function useOneSection() {
  const [open, setOpen] = useState<string | null>(null);
  const box = useRef<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    box.current = el;
  }, []);
  useEffect(() => {
    if (open === null) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const button = target?.closest?.("button");
      if (!button || button.closest("[data-section-toggle]")) return;
      if (box.current?.contains(button)) return;
      setOpen(null);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [open]);
  const toggle = useCallback((key: string) => setOpen((o) => (o === key ? null : key)), []);
  const close = useCallback(() => setOpen(null), []);
  return { open, toggle, close, ref };
}
