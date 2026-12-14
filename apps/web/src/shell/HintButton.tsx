import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from "react";

/** Whether the person last used the keyboard rather than a pointer, so that focus now comes from the keyboard. */
let byKeyboard = false;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (byKeyboard = true), true);
  document.addEventListener("pointerdown", () => (byKeyboard = false), true);
  document.addEventListener("mousedown", () => (byKeyboard = false), true);
}

/** How long the pointer rests on an icon button before its name shows. */
export const HINT_DELAY_MS = 2000;

/**
 * An icon button whose name shows as a small label once the pointer has rested on it for two seconds, and at once
 * on keyboard focus (it goes when the pointer leaves, focus moves on or the button is pressed). Screen readers get the name at once from `aria-label`.
 * Inputs: the name, the icon, an optional count shown as a badge, and the usual button attributes.
 */
export function HintButton({
  label,
  icon,
  badge,
  className = "icon-btn",
  ...rest
}: {
  label: string;
  icon: ReactNode;
  badge?: number;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label">) {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setShown(false);
  };
  useEffect(() => stop, []);
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        {...rest}
        aria-label={label}
        aria-describedby={shown ? id : undefined}
        className={className}
        onPointerEnter={(e) => {
          rest.onPointerEnter?.(e);
          stop();
          timer.current = setTimeout(() => setShown(true), HINT_DELAY_MS);
        }}
        onPointerLeave={(e) => {
          rest.onPointerLeave?.(e);
          stop();
        }}
        onFocus={(e) => {
          rest.onFocus?.(e);
          // Keyboard focus shows the name at once (docs/ui-standard.md §3); focus a click or a dialog gave does not.
          if (byKeyboard) setShown(true);
        }}
        onBlur={(e) => {
          rest.onBlur?.(e);
          stop();
        }}
        onClick={(e) => {
          stop();
          rest.onClick?.(e);
        }}
      >
        {icon}
        {badge !== undefined && badge > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -end-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-violet-700 px-1 text-[11px] font-semibold text-white"
          >
            {badge}
          </span>
        )}
      </button>
      {shown && (
        <span
          id={id}
          role="tooltip"
          className="pointer-events-none absolute top-full end-0 z-50 mt-1 rounded-md bg-slate-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-white shadow"
        >
          {label}
        </span>
      )}
    </span>
  );
}
