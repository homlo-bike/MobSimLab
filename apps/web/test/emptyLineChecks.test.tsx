/**
 * A saved street line with no points (Damascus "Line 3", saved empty by an agent) is listed in Checks and in
 * agents' check_design_rules, except while it is open in the street line tool.
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyLineChecks } from "../src/features/street-lines/EmptyLineChecks";
import type { SavedStreetLine, StreetLinesDoc } from "../src/features/street-lines/saved";
import { designChecks } from "../src/server/designChecks";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";

const empty = { id: "l3", name: "Line 3", view: { points: [], legs: [] } } as unknown as SavedStreetLine;
const doc = { lines: [empty] } as unknown as StreetLinesDoc;

describe("an empty street line", () => {
  it("is a warning in Checks, but not while it is being drawn", () => {
    let groups: CheckGroup[] = [];
    const Read = () => {
      groups = useCheckGroups();
      return null;
    };
    const { rerender } = render(
      <ChecksProvider>
        <EmptyLineChecks streetLines={doc} editing={null} />
        <Read />
      </ChecksProvider>,
    );
    const g = groups.find((x) => x.source === "empty-street-lines")!;
    expect(g.items).toEqual([
      { severity: "warning", text: "Line 3 has no points. Draw its route, or delete the line." },
    ]);
    rerender(
      <ChecksProvider>
        <EmptyLineChecks streetLines={doc} editing={0} />
        <Read />
      </ChecksProvider>,
    );
    expect(groups.find((x) => x.source === "empty-street-lines")?.items ?? []).toEqual([]);
  });

  it("is a warning in agents' check_design_rules", async () => {
    const done = await designChecks(
      [empty],
      null,
      { modes: [], parts: ["street_lines"] },
      {
        railwayDoc: null,
        railway: async () => null,
        depots: async () => [],
        swept: async () => {
          throw new Error("not asked");
        },
      },
    );
    expect(done.findings).toEqual([
      expect.objectContaining({ part: "street_lines", about: "Line 3", id: "l3", severity: "warning" }),
    ]);
  });
});
