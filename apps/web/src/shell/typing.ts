/**
 * Purpose: whether a key press belongs to text being typed, so map tools do not take it as a shortcut: its target
 * is a text field, or it reached the page itself while the person was typing into a text field a moment ago (the
 * field went away under the cursor when its panel was drawn again, and the next letters reached the page: B096,
 * "g" chose the signal tool and two clicks placed signals). A click or tap ends the typing.
 */
export function typingKey(ev: KeyboardEvent): boolean {
  if (inTextField(ev.target)) return true;
  return Date.now() - typedAt < TYPING_GRACE_MS && isPage(ev.target);
}

/** How long after a key typed into a text field a key reaching the page still counts as typing, ms. */
const TYPING_GRACE_MS = 2_000;

let typedAt = -Infinity;

function inTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) || el.isContentEditable === true);
}

function isPage(target: EventTarget | null): boolean {
  return !target || target === document.body || target === document.documentElement;
}

if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    (ev) => {
      if (inTextField(ev.target)) typedAt = Date.now();
    },
    true,
  );
  document.addEventListener("pointerdown", () => (typedAt = -Infinity), true);
}
