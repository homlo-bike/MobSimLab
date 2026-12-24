import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectsApi } from "../src/projects/api";
import {
  calendarFrom,
  type CalendarApi,
  countryWeekend,
  weekendDays,
  weekendFromDays,
  weekendOf,
  withCountryMoved,
} from "../src/workspace/calendar";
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

  it("drops the old country's weekend when the country changes, from Syria to Germany", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    const api = {
      update: async () => ({ ...project, country: { code: "DE", source: "planner" } }),
      valueHistory: async () => [],
    } as unknown as ProjectsApi;
    const saved: PreferencesDoc[] = [];
    const prefs = {
      values: {},
      calendar: {
        fetched: { "2027": [{ date: "2027-04-17", name: "Evacuation Day" }] },
        fetchedFor: "SY",
        weekend: countryWeekend("SY"),
      },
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
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "DE" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const cal = calendarFrom(saved.at(-1)!);
    expect(cal.fetched).toBeUndefined();
    expect(cal.weekend).toBeUndefined();
    expect(weekendDays(weekendOf({ ...cal, country: "DE" }))).toEqual([6, 0]);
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

describe("withCountryMoved", () => {
  it("keeps a weekend the planner chose, and the days added and removed", () => {
    const own = weekendFromDays([0], "SY");
    const cal = {
      fetched: { "2027": [] },
      fetchedFor: "SY",
      weekend: own,
      added: [{ date: "2027-05-01", name: "Depot day" }],
      removed: ["2027-04-17"],
    };
    const moved = withCountryMoved(cal, "SY", "DE");
    expect(moved.fetched).toBeUndefined();
    expect(moved.fetchedFor).toBeUndefined();
    expect(moved.weekend).toEqual(own);
    expect(moved.added).toEqual(cal.added);
    expect(moved.removed).toEqual(cal.removed);
    expect(withCountryMoved(cal, "SY", "sy")).toBe(cal);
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

  it("fetches the new country's holidays and weekend when the project's country changed", async () => {
    const calls: string[] = [];
    const saved: PreferencesDoc[] = [];
    const prefs = {
      values: {},
      calendar: {
        fetched: { "2026": [{ date: "2026-04-17", name: "Evacuation Day" }] },
        fetchedFor: "SY",
        weekend: countryWeekend("SY"),
      },
    } as PreferencesDoc;
    render(
      <HolidaysKeeper
        country="DE"
        preferences={prefs}
        onPreferences={(d) => saved.push(d)}
        api={holidaysApi(calls)}
        today={today}
      />,
    );
    await waitFor(() => expect(saved.length).toBeGreaterThan(0));
    expect(calls.every((c) => c.startsWith("DE/"))).toBe(true);
    const cal = calendarFrom(saved.at(-1)!);
    expect(cal.fetchedFor).toBe("DE");
    expect(cal.fetched?.["2026"]?.[0]?.name).toBe("Evacuation Day DE");
    expect(weekendDays(weekendOf(cal))).toEqual([6, 0]);
  });

  it("settles when two open copies of the project keep one preferences document", async () => {
    const calls: string[] = [];
    let saves = 0;
    const start = {
      values: {},
      calendar: { fetched: { "2026": [] }, fetchedFor: "SY", weekend: countryWeekend("SY") },
    } as PreferencesDoc;
    let latest = start;
    // Two pages (another Editor, or another tab) showing the same saved document, both with the new country.
    function TwoCopies() {
      const [doc, setDoc] = useState<PreferencesDoc>(start);
      const save = (d: PreferencesDoc) => {
        saves++;
        latest = d;
        setDoc(d);
      };
      return (
        <>
          <HolidaysKeeper
            country="DE"
            preferences={doc}
            onPreferences={save}
            api={holidaysApi(calls)}
            today={today}
          />
          <HolidaysKeeper
            country="DE"
            preferences={doc}
            onPreferences={save}
            api={holidaysApi(calls)}
            today={today}
          />
        </>
      );
    }
    render(<TwoCopies />);
    await waitFor(() => expect(calendarFrom(latest).fetchedFor).toBe("DE"));
    for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 10)));
    const settled = saves;
    for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(saves).toBe(settled);
    expect(saves).toBeLessThanOrEqual(4);
    expect(calls.every((c) => c.startsWith("DE/"))).toBe(true);
    expect(weekendDays(weekendOf(calendarFrom(latest)))).toEqual([6, 0]);
  });

  it("keeps nothing when the holidays answer is not a list of days", async () => {
    const saved: PreferencesDoc[] = [];
    const api = { holidays: async () => ({ error: "busy" }) as never };
    render(
      <HolidaysKeeper
        country="DE"
        preferences={{ values: {} }}
        onPreferences={(d) => saved.push(d)}
        api={api}
        today={today}
      />,
    );
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(saved.every((d) => !calendarFrom(d).fetched)).toBe(true);
  });
});
