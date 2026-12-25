// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";

/** The phone's side panel sheet: whether it is shown, at full height, and where a pull of its top edge started. */
export type PhoneSheet = {
  panelShown: boolean;
  setPanelShown: Dispatch<SetStateAction<boolean>>;
  sheetFull: boolean;
  setSheetFull: Dispatch<SetStateAction<boolean>>;
  sheetPull: RefObject<{ y: number } | null>;
};

/**
 * The state of the side panel as a sheet from the bottom on a phone, behind the panel button in the top bar. It
 * opens at half height, so the map above it stays in view and can be edited, and can be pulled up to the top.
 * However it was closed, it opens again at half height. While shown, Escape closes it (a listener on the window).
 */
export function usePhoneSheet(): PhoneSheet {
  const [panelShown, setPanelShown] = useState(false);
  const [sheetFull, setSheetFull] = useState(false);
  const sheetPull = useRef<{ y: number } | null>(null);
  // However it was closed, the sheet opens again at half height.
  if (!panelShown && sheetFull) setSheetFull(false);
  useEffect(() => {
    if (!panelShown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPanelShown(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelShown]);
  return { panelShown, setPanelShown, sheetFull, setSheetFull, sheetPull };
}
