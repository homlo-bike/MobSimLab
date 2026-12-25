// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";
import { ChevronDownIcon, CloseIcon } from "../shell/icons";
import { PROJECT_TOUR } from "../shell/Tour";
import type { PhoneSheet } from "./usePhoneSheet";

/** The tour on a phone, which has no Create tab: without the stops that open Create. */
export const PHONE_TOUR = PROJECT_TOUR.filter((s) => s.tab !== "create");

/**
 * A Create link opened on a phone: the page says Create needs a larger screen, between the top bar and the bottom
 * tabs, and has no side panel.
 */
export function CreateOnPhone({ top, bottomTabs }: { top: ReactNode; bottomTabs: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col">
      {top}
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">{t("create.phone.title")}</h1>
        <p className="max-w-md text-slate-600">{t("create.phone.hint")}</p>
      </main>
      {bottomTabs}
    </div>
  );
}

/**
 * The top edge of the side panel's sheet on a phone (hidden on a desktop): pulled up it grows the sheet to the
 * top, pulled down it shrinks it to half height or closes it; its buttons do the same.
 */
export function SheetHandle({
  sheetFull,
  setSheetFull,
  setPanelShown,
  sheetPull,
}: Pick<PhoneSheet, "sheetFull" | "setSheetFull" | "setPanelShown" | "sheetPull">) {
  const { t } = useI18n();
  return (
    <div
      className="flex shrink-0 touch-none items-center gap-1 p-1 md:hidden"
      data-testid="sheet-handle"
      onPointerDown={(e) => {
        if (e.target instanceof Element && e.target.closest("button")) return;
        sheetPull.current = { y: e.clientY };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerUp={(e) => {
        const from = sheetPull.current;
        sheetPull.current = null;
        if (!from) return;
        const dy = e.clientY - from.y;
        if (dy < -40) setSheetFull(true);
        else if (dy > 40) {
          if (sheetFull) setSheetFull(false);
          else setPanelShown(false);
        }
      }}
      onPointerCancel={() => (sheetPull.current = null)}
    >
      <button
        type="button"
        className="icon-btn"
        aria-label={sheetFull ? t("layout.sheet.shrink") : t("layout.sheet.grow")}
        aria-pressed={sheetFull}
        onClick={() => setSheetFull((v) => !v)}
      >
        <span className={sheetFull ? "" : "rotate-180"}>
          <ChevronDownIcon />
        </span>
      </button>
      <span className="mx-auto h-1.5 w-10 rounded-full bg-slate-300" aria-hidden="true" />
      <button
        type="button"
        className="icon-btn"
        aria-label={t("common.close")}
        onClick={() => setPanelShown(false)}
      >
        <CloseIcon />
      </button>
    </div>
  );
}
