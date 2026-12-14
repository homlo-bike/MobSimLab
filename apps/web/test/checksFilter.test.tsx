import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CheckItem, ChecksProvider, usePublishChecks } from "../src/shell/checks";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function Tool({ source, items }: { source: string; items: CheckItem[] }) {
  usePublishChecks(source, source, items);
  return null;
}

function page(rail: CheckItem[], street: CheckItem[]) {
  return (
    <MessageConsoleProvider on kinds={undefined} agents={false}>
      <ChecksProvider>
        <Tool source="Railway" items={rail} />
        <Tool source="Street line" items={street} />
        <MessageConsole />
      </ChecksProvider>
    </MessageConsoleProvider>
  );
}

const shownChecks = () =>
  screen
    .queryAllByRole("listitem")
    .map((li) => li.textContent ?? "")
    .filter((s) => s.length > 0);

describe("Checks tab filter", () => {
  it("shows all checks, or only the errors, or only the warnings", () => {
    render(
      page(
        [
          { severity: "error", text: "Curve radius 120 m is below the 150 m minimum." },
          { severity: "warning", text: "Open track end." },
          { severity: "info", text: "Diamond crossing at 30°." },
        ],
        [{ severity: "warning", text: "Stop just before a junction." }],
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    const filter = screen.getByRole("radiogroup", { name: "Checks" });
    expect(within(filter).getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
    expect(shownChecks()).toHaveLength(4);

    fireEvent.click(within(filter).getByRole("radio", { name: "Errors" }));
    expect(shownChecks()).toEqual([expect.stringContaining("Curve radius 120 m")]);
    // A tool with no errors is left out, heading and all.
    expect(screen.queryByRole("region", { name: "Street line" })).toBeNull();

    fireEvent.click(within(filter).getByRole("radio", { name: "Warnings" }));
    const warnings = shownChecks();
    expect(warnings).toHaveLength(2);
    expect(warnings.join(" ")).toContain("Open track end.");
    expect(warnings.join(" ")).toContain("Stop just before a junction.");
  });

  it("says so when there is nothing of the chosen kind", () => {
    render(page([{ severity: "warning", text: "Open track end." }], []));
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Errors" }));
    expect(screen.getByText("No errors")).toBeTruthy();
    expect(shownChecks()).toHaveLength(0);
  });

  it("opens a check's fix under it when the check is clicked, and runs it", () => {
    const run = vi.fn();
    const show = vi.fn();
    render(
      page(
        [
          {
            severity: "error",
            text: "Curve radius 20 m is below the 25 m minimum.",
            onShow: show,
            fixes: [{ label: "Set radius 25 m", run }],
          },
          { severity: "warning", text: "Ramp too long.", advice: "Lengthen the track." },
        ],
        [],
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    expect(screen.queryByTestId("check-fix")).toBeNull();
    const check = screen.getByRole("button", { name: /Curve radius 20 m/ });
    fireEvent.click(check);
    expect(show).toHaveBeenCalledOnce();
    expect(check.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Set radius 25 m" }));
    expect(run).toHaveBeenCalledOnce();
    // Another check's fix replaces it: one is open at a time.
    fireEvent.click(screen.getByRole("button", { name: /Ramp too long/ }));
    expect(screen.getAllByTestId("check-fix")).toHaveLength(1);
    expect(screen.getByText("Lengthen the track.")).toBeTruthy();
  });
});
