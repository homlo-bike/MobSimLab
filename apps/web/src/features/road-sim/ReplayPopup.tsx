/**
 * The pop-up of a vehicle or station picked on the replay map, and the short list shown when a click lands on
 * several vehicles. On a desktop it is a card beside what was picked, moving with a vehicle as the replay plays;
 * on a phone it is a sheet over the bottom of the screen, closed with × or by swiping it down. What it shows of
 * the vehicle or station goes in its body (`children`); Esc and a click on empty map close it too (the player).
 */
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { LonLat } from "../street-lines/types";

/** Below this width the pop-up is a bottom sheet (Tailwind's `md`, as the side panel). */
const PHONE_QUERY = "(max-width: 767px)";
/** How far the sheet is swiped down before it closes, px. */
const SWIPE_CLOSE_PX = 80;
/** Gap between the card and what it belongs to, and to the map's edge, px. */
const GAP = 16;
const EDGE = 8;

/** Purpose: whether the window is phone-narrow, following changes (turning the phone, resizing the window). */
export function usePhoneLayout(): boolean {
  const query = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);
  const [phone, setPhone] = useState(query);
  useEffect(() => {
    const m = typeof window !== "undefined" ? window.matchMedia?.(PHONE_QUERY) : undefined;
    if (!m) return;
    const on = () => setPhone(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return phone;
}

export function ReplayPopup({
  map,
  locate,
  subscribe,
  kicker,
  title,
  swatch,
  onClose,
  children,
}: {
  map: MapLibreMap;
  /** Where what the card belongs to is now; null to leave the card where it is. */
  locate: () => LonLat | null;
  /** Calls `place` each time the replay is drawn (the vehicle moved); gives back how to stop. */
  subscribe?: (place: () => void) => () => void;
  /** What it is (vehicle, station), above the name; absent for the list to choose from. */
  kicker?: string;
  title: string;
  /** The line's colour beside the name. */
  swatch?: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const phone = usePhoneLayout();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const latest = useRef(locate);
  latest.current = locate;

  // Into the card when it opens on something new, so a screen reader reads it and Tab reaches its buttons.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [title, kicker]);

  // Beside what was picked, on the side with room, kept inside the map; again as the map pans or the vehicle moves.
  useLayoutEffect(() => {
    if (phone) return;
    const place = () => {
      const el = ref.current;
      const at = latest.current();
      if (!el || !at || typeof map.project !== "function") return;
      const p = map.project(at);
      const box = map.getContainer().getBoundingClientRect();
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      // On the side text starts from (left in Arabic), else the other side when there is no room.
      const after = p.x + GAP;
      const before = p.x - GAP - w;
      const rtl = getComputedStyle(el).direction === "rtl";
      const fitsAfter = after + w <= box.width - EDGE;
      const left = rtl
        ? before >= EDGE || !fitsAfter
          ? Math.max(EDGE, before)
          : after
        : fitsAfter
          ? after
          : Math.max(EDGE, before);
      const top = Math.min(Math.max(EDGE, p.y - 28), Math.max(EDGE, box.height - EDGE - h));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.visibility = "visible";
    };
    place();
    map.on("move", place);
    const stop = subscribe?.(place);
    return () => {
      map.off("move", place);
      stop?.();
    };
  }, [map, phone, subscribe]);

  // Swiping the sheet down by its handle closes it; less than that springs back.
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const swipe = {
    onPointerDown: (e: PointerEvent) => {
      drag.current = { y: e.clientY, dy: 0 };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      if (!drag.current || !ref.current) return;
      drag.current.dy = Math.max(0, e.clientY - drag.current.y);
      ref.current.style.transform = `translateY(${drag.current.dy}px)`;
    },
    onPointerUp: () => {
      const dy = drag.current?.dy ?? 0;
      drag.current = null;
      if (ref.current) ref.current.style.transform = "";
      if (dy > SWIPE_CLOSE_PX) onClose();
    },
  };
  const swipeEnd = { onPointerUp: swipe.onPointerUp, onPointerCancel: swipe.onPointerUp };

  const card = (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-replay-popup=""
      className={
        phone
          ? "fixed inset-x-0 bottom-0 z-[55] flex max-h-[50dvh] flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white text-sm shadow-[0_-4px_20px_rgba(15,23,42,.18)] outline-none"
          : "invisible absolute z-20 flex max-h-[calc(100%-1rem)] w-80 max-w-[calc(100%-1rem)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-lg outline-none"
      }
    >
      {phone && (
        <div
          aria-hidden="true"
          className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1"
          {...swipe}
          {...swipeEnd}
        >
          <span className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>
      )}
      <div
        className={`flex shrink-0 items-start justify-between gap-3 px-3.5 ${phone ? "touch-none pb-2" : "pt-3 pb-2"}`}
        {...(phone ? { ...swipe, ...swipeEnd } : {})}
      >
        <div className="min-w-0">
          {kicker && <p className="caps">{kicker}</p>}
          <h2 id={titleId} className="flex items-center gap-2 text-lg leading-tight font-semibold">
            {swatch && (
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)]"
                style={{ background: swatch }}
              />
            )}
            <span className="break-words">{title}</span>
          </h2>
        </div>
        <button
          type="button"
          className="icon-btn shrink-0"
          aria-label={t("common.close")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children && <div className="min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5">{children}</div>}
    </div>
  );
  return createPortal(card, phone ? document.body : map.getContainer());
}
