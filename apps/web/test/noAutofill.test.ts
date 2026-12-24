import { afterEach, describe, expect, it } from "vitest";
import { stopAutofill } from "../src/shell/noAutofill";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("stopAutofill", () => {
  it("turns the browser's suggestions off on text fields that did not choose, now and as they are added", async () => {
    document.body.innerHTML = `<label>Name <input id="a"></label><input id="pw" type="password">`;
    const stop = stopAutofill(document.body);
    expect(document.getElementById("a")!.getAttribute("autocomplete")).toBe("off");
    // A password field is not a text field the planner names something in: left to the browser.
    expect(document.getElementById("pw")!.hasAttribute("autocomplete")).toBe(false);

    const box = document.createElement("div");
    box.innerHTML = `<input id="b" type="search"><input id="c" autocomplete="url"><input id="d" type="checkbox">`;
    document.body.appendChild(box);
    await Promise.resolve();
    expect(document.getElementById("b")!.getAttribute("autocomplete")).toBe("off");
    // A field that sets its own keeps it; a checkbox has none.
    expect(document.getElementById("c")!.getAttribute("autocomplete")).toBe("url");
    expect(document.getElementById("d")!.hasAttribute("autocomplete")).toBe(false);
    stop();
  });
});
