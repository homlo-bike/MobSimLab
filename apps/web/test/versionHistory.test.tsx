import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DrawingConflict } from "../src/projects/drawings";
import type { DrawingVersions } from "../src/projects/versions";
import { VersionHistory } from "../src/workspace/VersionHistory";

afterEach(cleanup);

const list = (current: number): DrawingVersions => ({
  parts: [
    { kind: "railway", versions: 3 },
    { kind: "street-lines", versions: 1 },
  ],
  current,
  more: false,
  versions: [
    {
      version: 3,
      savedAt: "2026-12-16T07:38:15Z",
      savedBy: { id: "u1", displayName: "Homlo" },
      agent: null,
      restoredFrom: null,
      stats: { stations: 0, tracks: 0, switches: 0, km: 0 },
    },
    {
      version: 2,
      savedAt: "2026-12-16T07:30:00Z",
      savedBy: { id: "u1", displayName: "Homlo" },
      agent: { client: "Rail agent", tool: "add_rail_track" },
      restoredFrom: null,
      stats: { stations: 40, tracks: 152, switches: 12, km: 1240.4 },
    },
    {
      version: 1,
      savedAt: "2026-12-15T07:30:00Z",
      savedBy: null,
      agent: null,
      restoredFrom: null,
      stats: { stations: 40, tracks: 150, switches: 12, km: 1230 },
    },
  ],
});

function setup(restore = vi.fn(async () => ({ version: 4 })), owner = false) {
  const api = {
    versions: vi.fn(async () => ({ ...list(3), canDeleteOlder: owner })),
    restoreVersion: restore,
    deleteOlderVersions: vi.fn(async () => 2),
  };
  const drawings = {
    settled: vi.fn(async () => true),
    versionOf: vi.fn(() => 3),
    remoteSaved: vi.fn(),
  };
  const onPreview = vi.fn();
  render(
    <VersionHistory
      api={api}
      projectId="p1"
      drawings={drawings}
      editable
      onPreview={onPreview}
      onClose={() => undefined}
    />,
  );
  return { api, drawings, onPreview, restore };
}

describe("deleting older versions", () => {
  it("is offered to Owners only", async () => {
    setup();
    await screen.findByText("Version 3");
    expect(screen.queryByRole("button", { name: "Delete older versions" })).toBeNull();
  });

  it("asks first, then deletes every version but the current one", async () => {
    const { api } = setup(undefined, true);
    await screen.findByText("Version 3");
    fireEvent.click(screen.getByRole("button", { name: "Delete older versions" }));
    expect(api.deleteOlderVersions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.deleteOlderVersions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete older versions" }));
    screen.getByRole("alertdialog");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete older versions" }).at(-1)!);
    await screen.findByText("2 older versions were deleted.");
    expect(api.deleteOlderVersions).toHaveBeenCalledWith("p1", "railway");
    await waitFor(() => expect(api.versions).toHaveBeenCalledTimes(2));
  });
});

describe("version history panel", () => {
  it("lists versions newest first with who saved them and the change in tracks and km", async () => {
    setup();
    await screen.findByText("Version 3");
    expect(screen.getByText("Current")).toBeTruthy();
    expect(screen.getByText(/Rail agent \(agent\)/)).toBeTruthy();
    expect(screen.getByText(/Tracks: 0 \(−152\)/)).toBeTruthy();
    expect(screen.getByText(/Tracks: 152 \(\+2\)/)).toBeTruthy();
    expect(screen.getByText(/Track km: 1,240.4 \(\+10.4\)/)).toBeTruthy();
    // The current version has no Restore button.
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
  });

  it("previews a railway version and restores one as a new version", async () => {
    const { drawings, onPreview, restore } = setup();
    await screen.findByText("Version 2");
    fireEvent.click(screen.getAllByRole("button", { name: "Preview on map" })[1]!);
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ version: 2 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    await screen.findByText("Version 2 was restored as version 4.");
    expect(restore).toHaveBeenCalledWith("p1", "railway", 2, 3);
    expect(drawings.settled).toHaveBeenCalledWith("railway");
    expect(drawings.remoteSaved).toHaveBeenCalledWith("railway", 4, null);
  });

  it("waits for the person's own save of the part, and restores from the version it made", async () => {
    const { drawings, restore } = setup();
    let answer: (saved: boolean) => void = () => undefined;
    drawings.settled.mockImplementationOnce(() => new Promise<boolean>((ok) => (answer = ok)));
    await screen.findByText("Version 2");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    expect(restore).not.toHaveBeenCalled();
    drawings.versionOf.mockReturnValue(4);
    answer(true);
    await waitFor(() => expect(restore).toHaveBeenCalledWith("p1", "railway", 2, 4));
  });

  it("restores nothing while the person's own changes of the part are not saved", async () => {
    const { drawings, restore } = setup();
    drawings.settled.mockResolvedValueOnce(false);
    await screen.findByText("Version 2");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    await screen.findByRole("alert");
    expect(restore).not.toHaveBeenCalled();
  });

  it("says so when someone saved in between", async () => {
    setup(
      vi.fn(async () => {
        throw new DrawingConflict(null);
      }),
    );
    await screen.findByText("Version 2");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/saved this part a moment ago/),
    );
  });
});
