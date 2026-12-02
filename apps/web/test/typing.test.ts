import { describe, expect, it } from "vitest";
import { typingKey } from "../src/shell/typing";

const press = (target: Element) => {
  const ev = new KeyboardEvent("keydown", { key: "g", bubbles: true });
  target.dispatchEvent(ev);
  return ev;
};

describe("Keys typed into text, not shortcuts (B096)", () => {
  it("counts keys in a text field as typing, and keys on the page otherwise not", () => {
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(typingKey(press(document.body))).toBe(false);
    const area = document.createElement("textarea");
    document.body.append(area);
    expect(typingKey(press(area))).toBe(true);
    area.remove();
  });

  it("counts keys reaching the page right after typing into a field that went away as typing, until a click", () => {
    const area = document.createElement("textarea");
    document.body.append(area);
    press(area);
    // The panel is drawn again while typing: the field is gone and the next letters reach the page.
    area.remove();
    expect(typingKey(press(document.body))).toBe(true);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(typingKey(press(document.body))).toBe(false);
  });
});
