import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommentsApi, ProjectComment } from "../src/features/comments/api";
import {
  type CommentStop,
  CommentsProvider,
  ObjectComments,
  stopSegments,
} from "../src/features/comments/Comments";
import { CommentsTab } from "../src/features/comments/CommentsTab";
import {
  doneCommentFocus,
  focusCommentObject,
  pendingCommentFocus,
  useCommentFocus,
} from "../src/features/comments/focus";
import type { CommentNotice, CommentNotices } from "../src/features/comments/notices";

afterEach(cleanup);

const comment = (over: Partial<ProjectComment>): ProjectComment => ({
  id: "c1",
  objectType: "station",
  objectId: "7",
  parentId: null,
  body: "Too close to station 6?",
  author: { id: "u2", displayName: "Carol" },
  createdAt: "2026-11-16T10:00:00.000Z",
  editedAt: null,
  resolvedAt: null,
  resolvedBy: null,
  ...over,
});

const api = (rows: ProjectComment[]): CommentsApi => ({
  list: vi.fn(async () => ({ comments: rows, participants: { people: [], agents: [] } })),
  add: vi.fn(),
  setStatus: vi.fn(),
  edit: vi.fn(),
  resolve: vi.fn(),
  remove: vi.fn(),
});

const notices = (comments: CommentNotice[] = []): CommentNotices => ({
  total: comments.length,
  mentions: 0,
  comments,
  markRead: vi.fn(),
});

const rows = [
  comment({}),
  comment({ id: "c2", parentId: "c1", body: "Yes, move it", createdAt: "2026-11-16T11:00:00.000Z" }),
  comment({
    id: "c3",
    objectType: "track",
    objectId: "3",
    body: "Curve too tight",
    createdAt: "2026-11-15T10:00:00.000Z",
    author: { id: "u1", displayName: "Me" },
  }),
  comment({
    id: "c4",
    objectType: "service-line",
    objectId: "9",
    body: "Old idea",
    status: "dismissed",
    resolvedAt: "2026-11-16T12:00:00.000Z",
  }),
];

function setup(n: CommentNotices, onOpenObject = vi.fn()) {
  render(
    <CommentsProvider api={api(rows)} canComment canModerate={false} userId="u1">
      <CommentsTab
        notices={n}
        projectId="p1"
        labelOf={(type, id) => `${type} ${id}`}
        onOpenObject={onOpenObject}
      />
    </CommentsProvider>,
  );
  return onOpenObject;
}

describe("console Comments tab", () => {
  it("lists the project's open threads, newest activity first, and filters them", async () => {
    setup(notices());
    expect(await screen.findByText("station 7")).toBeTruthy();
    const names = () =>
      screen.getAllByTitle("Show it on the map in its tool").map((b) => b.textContent ?? "");
    expect(names()).toHaveLength(2);
    expect(names()[0]).toContain("station 7");
    expect(names()[0]).toContain("1 reply");
    // The dismissed thread shows under its status.
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "dismissed" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("Old idea");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "open" } });
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "mine" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("Curve too tight");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "all" } });
    // The search looks in replies too.
    fireEvent.change(screen.getByLabelText("Search comments"), { target: { value: "move it" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("station 7");
  });

  it("shows a thread's object and marks it read when chosen", async () => {
    const n = notices([{ ...comment({ id: "c2", parentId: "c1" }), projectId: "p1", projectName: "Here" }]);
    const open = setup(n);
    await screen.findByText("station 7");
    fireEvent.click(screen.getAllByTitle("Show it on the map in its tool")[0]!);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "c1", objectType: "station" }));
    expect(n.markRead).toHaveBeenCalledWith({ ids: ["c2"] });
  });

  it("lists the other projects' new comments on their own tab", async () => {
    setup(notices([{ ...comment({ id: "x1", body: "Elsewhere" }), projectId: "p2", projectName: "Other" }]));
    await screen.findByText("station 7");
    expect(screen.queryByText("Elsewhere")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Other projects (1)" }));
    expect(screen.getByText("Elsewhere")).toBeTruthy();
  });
});

describe("comment focus", () => {
  it("hands a request to the edit tool of its object type until it is done", () => {
    const rail = renderHook(() => useCommentFocus(["station", "track"]));
    const depot = renderHook(() => useCommentFocus(["depot"]));
    act(() => focusCommentObject("station", 7));
    expect(rail.result.current.focus).toMatchObject({ type: "station", id: "7" });
    expect(depot.result.current.focus).toBeNull();
    const n = rail.result.current.focus!.n;
    act(() => focusCommentObject("station", 7));
    // An older request's done leaves the newer one.
    act(() => doneCommentFocus(n));
    expect(pendingCommentFocus()).not.toBeNull();
    act(() => rail.result.current.done(rail.result.current.focus!.n));
    expect(pendingCommentFocus()).toBeNull();
    expect(rail.result.current.focus).toBeNull();
  });
});

describe("#stops in service line comments", () => {
  const stops: CommentStop[] = [
    { name: "Central", station: 1 },
    { name: "Central Park", station: 2 },
    { name: "Mill" },
  ];

  it("finds the longest stop name after #, and only whole names", () => {
    expect(stopSegments("From #Central Park to #Central, not #Millbrook", stops)).toEqual([
      "From ",
      { text: "#Central Park", stop: stops[1] },
      " to ",
      { text: "#Central", stop: stops[0] },
      ", not #Millbrook",
    ]);
    expect(stopSegments("no stops here", stops)).toEqual(["no stops here"]);
  });

  it("suggests the line's stops after # and links them in the text", async () => {
    const onStop = vi.fn();
    render(
      <CommentsProvider
        api={api([
          comment({ objectType: "service-line", objectId: "9", body: "Skip #Central Park at night" }),
        ])}
        canComment
        canModerate={false}
        userId="u1"
        stopsOf={(type) => (type === "service-line" ? stops : [])}
        onStop={onStop}
      >
        <ObjectComments type="service-line" id={9} />
      </CommentsProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "#Central Park" }));
    expect(onStop).toHaveBeenCalledWith(stops[1]);
    const box = screen.getAllByPlaceholderText(/Write a comment|Reply/)[0]!;
    fireEvent.change(box, { target: { value: "What about #cen" } });
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["#Central", "#Central Park"]);
    fireEvent.click(screen.getAllByRole("option")[1]!);
    expect((box as HTMLTextAreaElement).value).toBe("What about #Central Park ");
  });
});
