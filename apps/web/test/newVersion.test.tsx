import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { entryScript, NewVersionBar } from "../src/shell/newVersion";

const page = (src: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head></html>`;

beforeEach(() => {
  const s = document.createElement("script");
  s.type = "module";
  s.setAttribute("src", "/assets/index-old.js");
  document.head.append(s);
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll("script").forEach((s) => s.remove());
  vi.unstubAllGlobals();
});

const served = (src: string) => {
  const f = vi.fn(async () => new Response(page(src)));
  vi.stubGlobal("fetch", f);
  return f;
};

describe("app updated while a page is open", () => {
  it("reads the entry script of a page", () => {
    expect(entryScript(page("/assets/index-3f2a.js"))).toBe("/assets/index-3f2a.js");
    expect(entryScript("<html></html>")).toBeNull();
    expect(entryScript(`<script type="module">init()</script>${page("/assets/index-9b.js")}`)).toBe(
      "/assets/index-9b.js",
    );
  });

  it("offers a reload once the server serves another build, and can wait for later", async () => {
    const f = served("/assets/index-new.js");
    render(
      <>
        <button type="button">Map</button>
        <NewVersionBar enabled />
      </>,
    );
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(f).toHaveBeenCalledWith("/", expect.objectContaining({ cache: "no-store" }));
    expect((await screen.findByRole("alert")).textContent).toContain("MobSimLab was updated");
    const map = screen.getByRole("button", { name: "Map" });
    const later = screen.getByRole("button", { name: "Later" });
    map.focus();
    fireEvent.focus(later, { relatedTarget: map });
    later.focus();
    fireEvent.click(later);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(map);
  });

  it("stays quiet while the same build is served", async () => {
    const f = served("/assets/index-old.js");
    render(<NewVersionBar enabled />);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(f).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
