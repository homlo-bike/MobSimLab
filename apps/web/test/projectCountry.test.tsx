import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectsApi } from "../src/projects/api";
import { calendarFrom, type CalendarApi, weekendDays, weekendOf } from "../src/workspace/calendar";
import { HolidaysKeeper } from "../src/workspace/HolidaysKeeper";
import { ProjectPreferences } from "../src/workspace/ProjectPreferences";
import type { PreferencesDoc } from "../src/workspace/preferences";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const project: Project = {
  id: "country-test",
  name: "Homs tram",
  description: "",
  areaName: null,
  modes: ["tram"],
  myRole: "owner",
  viaPublic: false,
  owner: { id: "u1", displayName: null },
  memberCount: 1,
  visibility: "private",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  archivedAt: null,
  country: { code: "SY", source: "first_item" },
};

const today = new Date("2026-06-01T00:00:00Z");
const holidaysApi = (calls: string[]): CalendarApi => ({
  holidays: async (country, year) => {
    calls.push(`${country}/${year}`);
    return [{ date: `${year}-04-17`, name: `Evacuation Day ${country}` }];
  },
});

describe("The project's country in Project preferences", () => {
  it("shows the country found from the map, and sends a new one with the details", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const sent: unknown[] = [];
    const api = {
      update: async (_id: string, body: unknown) => {
        sent.push(body);
        return { ...project, country: { code: "LB", source: "planner" } };
      },
      valueHistory: async () => [],
    } as unknown as ProjectsApi;
    const saved: PreferencesDoc[] = [];
    const prefs: PreferencesDoc = {
      values: {},
      calendar: { fetched: { "2027": [{ date: "2027-04-17", name: "Evacuation Day" }] } },
    } as PreferencesDoc;
    render(
      <ProjectPreferences
        api={api}
        project={project}
        onSaved={() => {}}
        preferences={prefs}
        onPreferences={(d) => saved.push(d)}
      />,
    );
    const field = screen.getByLabelText("Country") as HTMLInputElement;
    expect(field.value).toBe("SY");
    expect(screen.getByText(/^SY, found from the map/)).toBeTruthy();

    fireEvent.change(field, { target: { value: "lb" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(sent).toEqual([{ name: "Homs tram", description: "", modes: ["tram"], country: "LB" }]);
    // The kept holidays were Syria's: they go, and Lebanon's are fetched.
    expect(calendarFrom(saved.at(-1)!).fetched).toBeUndefined();
  });

  it("does not send the country when only the details change", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const sent: Record<string, unknown>[] = [];
    const api = {
      update: async (_id: string, body: Record<string, unknown>) => {
        sent.push(body);
        return project;
      },
      valueHistory: async () => [],
    } as unknown as ProjectsApi;
    render(
      <ProjectPreferences
        api={api}
        project={{ ...project, country: null }}
        onSaved={() => {}}
        preferences={null}
      />,
    );
    expect(screen.getByText(/^Found from the first thing drawn on the map/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Homs trams" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(sent).toHaveLength(1);
    expect("country" in sent[0]!).toBe(false);
  });
});

describe("HolidaysKeeper", () => {
  it("keeps the country's holidays and weekend as soon as the country is known", async () => {
    const calls: string[] = [];
    const saved: PreferencesDoc[] = [];
    let prefs: PreferencesDoc = { values: {} };
    const onPreferences = (d: PreferencesDoc) => {
      saved.push(d);
      prefs = d;
    };
    const { rerender } = render(
      <HolidaysKeeper
        country={null}
        preferences={prefs}
        onPreferences={onPreferences}
        api={holidaysApi(calls)}
        today={today}
      />,
    );
    expect(calls).toEqual([]);
    rerender(
      <HolidaysKeeper
        country="SY"
        preferences={prefs}
        onPreferences={onPreferences}
        api={holidaysApi(calls)}
        today={today}
      />,
    );
    await waitFor(() => expect(saved.length).toBeGreaterThan(0));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.startsWith("SY/"))).toBe(true);
    const cal = calendarFrom(saved.at(-1)!);
    expect(Object.keys(cal.fetched ?? {}).length).toBe(calls.length);
    // Syria rests on Friday and Saturday, kept in the project so every tool's day types follow it.
    expect(weekendDays(weekendOf(cal))).toEqual([5, 6]);
  });

  it("fetches nothing for a reader, and follows the Calendar's own country over the project's", async () => {
    const calls: string[] = [];
    render(
      <HolidaysKeeper country="SY" preferences={{ values: {} }} api={holidaysApi(calls)} today={today} />,
    );
    const saved: PreferencesDoc[] = [];
    render(
      <HolidaysKeeper
        country="SY"
        preferences={{ values: {}, calendar: { country: "DE" } } as PreferencesDoc}
        onPreferences={(d) => saved.push(d)}
        api={holidaysApi(calls)}
        today={today}
      />,
    );
    await waitFor(() => expect(saved.length).toBeGreaterThan(0));
    expect(calls.every((c) => c.startsWith("DE/"))).toBe(true);
  });
});
