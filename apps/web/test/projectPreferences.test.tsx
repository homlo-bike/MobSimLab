import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectsApi } from "../src/projects/api";
import { ProjectPreferences } from "../src/workspace/ProjectPreferences";
import type { PreferencesDoc } from "../src/workspace/preferences";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const project: Project = {
  id: "nav-test",
  name: "Riverside tram",
  description: "",
  areaName: "Riverside",
  modes: ["tram", "bus"],
  myRole: "owner",
  viaPublic: false,
  owner: { id: "u1", displayName: null },
  memberCount: 1,
  visibility: "private",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  archivedAt: null,
};
const api = { update: async () => project, valueHistory: async () => [] } as unknown as ProjectsApi;

/** The section headings a person sees now (hidden groups are left out). */
const headings = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);

describe("Project preferences navigation", () => {
  it("shows one section at a time and lists the open group's sections", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    render(
      <ProjectPreferences api={api} project={project} onSaved={() => {}} preferences={{ values: {} }} />,
    );
    expect(headings()).toEqual(["Project"]);

    fireEvent.click(screen.getAllByRole("button", { name: "Country and prices" })[0]!);
    expect(headings()).toEqual(["Country and prices"]);
    expect(
      screen.getAllByRole("button", { name: "Country and prices" })[0]!.getAttribute("aria-current"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Network design" }));
    expect(screen.getByRole("button", { name: "Network design" }).getAttribute("aria-current")).toBe("true");
    expect(headings()).toEqual(["Design rules per mode"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Custom rules" })[0]!);
    expect(headings()).toEqual(["Custom rules"]);
    expect(screen.getByText(/^Rules the project makes itself/)).toBeTruthy();
  });

  it("has no plugins section and keeps spare vehicles under Vehicles and fleet", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const saved: PreferencesDoc[] = [];
    render(
      <ProjectPreferences
        api={api}
        project={project}
        onSaved={() => {}}
        preferences={{ values: {} }}
        onPreferences={(d) => saved.push(d)}
      />,
    );
    expect(screen.queryByRole("button", { name: "Plugins" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Vehicles and fleet" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Spare vehicles" })[0]!);
    expect(headings()).toEqual(["Spare vehicles"]);
    fireEvent.change(screen.getByLabelText("Tram"), { target: { value: "20" } });
    expect(saved.at(-1)?.values["mode.spare_share.tram"]).toBe(0.2);
  });

  it("lists the project chat in its own Chat group, and has no Chat group without it", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const { unmount } = render(
      <ProjectPreferences
        api={api}
        project={project}
        onSaved={() => {}}
        preferences={{ values: {} }}
        chatSharing={<h2>Project chat</h2>}
      />,
    );
    expect(headings()).not.toContain("Project chat");
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(headings()).toContain("Project chat");
    expect(headings()).not.toContain("Country and prices");
    unmount();
    render(
      <ProjectPreferences api={api} project={project} onSaved={() => {}} preferences={{ values: {} }} />,
    );
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
  });

  it("searches the text of every section, across the groups", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    render(
      <ProjectPreferences api={api} project={project} onSaved={() => {}} preferences={{ values: {} }} />,
    );
    fireEvent.change(screen.getByLabelText("Search preferences"), {
      target: { value: "Background car traffic" },
    });
    expect(headings()).toContain("Road simulation");
    expect(headings()).not.toContain("Project");

    // A parameter of a group not shown in All parameters is found, and its group shown (B086).
    fireEvent.change(screen.getByLabelText("Search preferences"), {
      target: { value: "timetable.max_terminal_wait_min" },
    });
    expect(headings()).toContain("All parameters");
    expect(
      screen.getByLabelText(/^Longest a vehicle waits at a terminal for its next trip/, {
        selector: "input",
      }),
    ).toBeTruthy();

    // Words in any order, and as part of longer words: the timetable's "Longest wait at a terminal" finds the
    // parameter "Longest a vehicle waits at a terminal…" (O77).
    for (const words of ["terminal", "Terminal wait", "Longest wait at a terminal"]) {
      fireEvent.change(screen.getByLabelText("Search preferences"), { target: { value: words } });
      expect(headings(), words).toContain("All parameters");
      expect(
        screen.getByLabelText(/^Longest a vehicle waits at a terminal for its next trip/, {
          selector: "input",
        }),
      ).toBeTruthy();
    }

    fireEvent.change(screen.getByLabelText("Search preferences"), { target: { value: "zzzz nothing" } });
    expect(screen.getByRole("status").textContent).toBe("Nothing matches “zzzz nothing”.");
  });
});

describe("Project preferences → Visuals", () => {
  it("sets the delays and colours of the simulation's vehicles in their own tab, and puts the defaults back", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const saved: PreferencesDoc[] = [];
    const { rerender } = render(
      <ProjectPreferences
        api={api}
        project={project}
        onSaved={() => {}}
        preferences={{ values: {} }}
        onPreferences={(d) => saved.push(d)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Visuals" }));
    expect(headings()).toEqual(["Vehicles in the simulation"]);
    expect((screen.getByLabelText("In service, on time") as HTMLInputElement).value).toBe("#16a34a");

    fireEvent.change(screen.getByLabelText("Late up to (minutes late); later is very late"), {
      target: { value: "5" },
    });
    expect(saved.at(-1)?.visuals).toEqual({ late_min: 5 });
    fireEvent.change(screen.getByLabelText("Parked in the depot"), { target: { value: "#AABBCC" } });
    expect(saved.at(-1)?.visuals).toEqual({ colors: { parked: "#aabbcc" } });

    rerender(
      <ProjectPreferences
        api={api}
        project={project}
        onSaved={() => {}}
        preferences={{ values: {}, visuals: { late_min: 5, colors: { parked: "#aabbcc" } } }}
        onPreferences={(d) => saved.push(d)}
      />,
    );
    expect((screen.getByLabelText("Parked in the depot") as HTMLInputElement).value).toBe("#aabbcc");
    for (const b of screen.getAllByRole("button", { name: "Use the default" })) fireEvent.click(b);
    expect(saved.at(-1)?.visuals).toEqual({ late_min: 5 });
  });
});
