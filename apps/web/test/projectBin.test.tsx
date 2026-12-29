/**
 * The delete dialog says deleted projects stay in the bin for 30 days; the projects home's Bin lists the ones the
 * person owns, with the day each is removed for good, and brings one back.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BinnedProject, Project, ProjectsApi } from "../src/projects/api";
import { ProjectsHome } from "../src/projects/ProjectsHome";

afterEach(cleanup);

const project = (id: string, name: string, extra: object = {}) =>
  ({
    id,
    name,
    description: "",
    areaName: null,
    modes: [],
    myRole: "owner",
    viaPublic: false,
    owner: { id: "me", displayName: "Homlo" },
    memberCount: 1,
    visibility: "private",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    archivedAt: null,
    ...extra,
  }) as Project;

function fakeApi() {
  const binned: BinnedProject[] = [
    project("p2", "Old tram study", {
      deletedAt: "2026-12-20T10:00:00Z",
      purgeAt: "2027-01-19T10:00:00Z",
    }) as BinnedProject,
  ];
  const live = [project("p1", "Damascus trams")];
  return {
    list: vi.fn(async (archived = false) => (archived ? [] : [...live])),
    listPublic: vi.fn(async () => []),
    listBin: vi.fn(async () => [...binned]),
    restore: vi.fn(async (id: string) => {
      const i = binned.findIndex((p) => p.id === id);
      const [p] = binned.splice(i, 1);
      live.push(project(p!.id, p!.name));
      return live.at(-1)!;
    }),
  };
}

describe("the projects bin", () => {
  it("lists the binned projects with the day they are removed for good, and restores one", async () => {
    const api = fakeApi();
    render(
      <ProjectsHome
        api={api as unknown as ProjectsApi}
        meId="me"
        canCreate={false}
        onOpen={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Bin" }));
    const bin = screen.getByRole("region", { name: "Bin" });
    expect(within(bin).getByText("Old tram study")).toBeTruthy();
    expect(within(bin).getByText(/Removed for good on .*2027/)).toBeTruthy();
    expect(screen.queryByText("Damascus trams")).toBeNull();

    fireEvent.click(within(bin).getByRole("button", { name: "Restore Old tram study" }));
    expect(await screen.findByText("Restored Old tram study.")).toBeTruthy();
    expect(api.restore).toHaveBeenCalledWith("p2");
    await waitFor(() => expect(within(bin).getByText("Nothing here.")).toBeTruthy());

    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    expect(await screen.findByText("Old tram study")).toBeTruthy();
  });

  it("says when restoring fails, and keeps the project in the bin", async () => {
    const api = fakeApi();
    api.restore.mockRejectedValueOnce(new Error("project is not in the bin"));
    render(
      <ProjectsHome
        api={api as unknown as ProjectsApi}
        meId="me"
        canCreate={false}
        onOpen={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Bin" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore Old tram study" }));
    expect((await screen.findByRole("alert")).textContent).toContain("project is not in the bin");
    expect(screen.getByText("Old tram study")).toBeTruthy();
  });
});
