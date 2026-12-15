import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { lazyNamed, LoadingScreen } from "../src/shell/lazy";

afterEach(cleanup);

describe("a screen whose code did not download", () => {
  it("says so with a Reload page button instead of blanking the page", async () => {
    const Panel = lazyNamed(
      (): Promise<{ Panel: ComponentType }> =>
        Promise.reject(
          new TypeError("Failed to fetch dynamically imported module: /assets/AgentsPanel-x.js"),
        ),
      "Panel",
    );
    render(
      <LoadingScreen>
        <Panel />
      </LoadingScreen>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("This part of the app did not load.");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
  });

  it("shows the component once its code has downloaded", async () => {
    const Panel = lazyNamed(async () => ({ Panel: () => <p>Agents</p> }), "Panel");
    render(
      <LoadingScreen>
        <Panel />
      </LoadingScreen>,
    );
    await screen.findByText("Agents");
  });
});
