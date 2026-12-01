import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectsApi } from "../src/projects/api";
import { ShareDialog } from "../src/projects/ProjectDialogs";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const project = {
  id: "p1",
  name: "Damascus trams",
  myRole: "owner",
  visibility: "private",
} as unknown as Project;

function fakeApi() {
  return {
    members: vi.fn(async () => [
      { userId: "me", displayName: "Homlo", email: "h@example.org", role: "owner" },
    ]),
    memberSuggestions: vi.fn(async () => [
      { userId: "u2", displayName: "Ana Kovač", email: "ana@example.org", picture: null },
      { userId: "u3", displayName: null, email: "anatol@example.org", picture: null },
    ]),
    addMember: vi.fn(async () => []),
  };
}

function open(api: ReturnType<typeof fakeApi>, p = project) {
  render(
    <ShareDialog
      api={api as unknown as ProjectsApi}
      project={p}
      meId="me"
      focus="invite"
      onChanged={() => undefined}
      onLeft={() => undefined}
      onClose={() => undefined}
    />,
  );
  return screen.getByRole("combobox", { name: "Invite by e-mail" });
}

describe("people suggested in the share dialog", () => {
  it("suggests people after two letters, and a pick fills their e-mail", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    const input = open(api);
    fireEvent.change(input, { target: { value: "a" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(api.memberSuggestions).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "an" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(api.memberSuggestions).toHaveBeenCalledWith("p1", "an");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["AKAna Kovačana@example.org", "ANanatol@example.org"]);
    fireEvent.mouseDown(options[0]!);
    expect((input as HTMLInputElement).value).toBe("ana@example.org");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("is used with the arrow keys and Enter, and Escape closes the list only", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    const input = open(api);
    fireEvent.change(input, { target: { value: "ana" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("share-suggestion-1");
    fireEvent.keyDown(input, { key: "Enter" });
    expect((input as HTMLInputElement).value).toBe("anatol@example.org");
    expect(api.addMember).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "ana" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Invite by e-mail" })).toBe(input);
  });
});
