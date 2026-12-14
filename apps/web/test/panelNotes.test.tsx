import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOTE_MAX, Notes } from "../src/features/railways/panelControls";

afterEach(cleanup);

describe("notes on a station, track or switch (#325)", () => {
  it("hands the note over when the field is left, not on every key", () => {
    const seen = vi.fn();
    render(<Notes value={undefined} onChange={seen} />);
    const box = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    expect(box.maxLength).toBe(NOTE_MAX);
    fireEvent.change(box, { target: { value: "Moved 200 m east" } });
    fireEvent.change(box, { target: { value: "Moved 200 m east to clear the wadi  " } });
    expect(box.value).toBe("Moved 200 m east to clear the wadi  ");
    expect(seen).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(seen.mock.calls).toEqual([["Moved 200 m east to clear the wadi"]]);
  });

  it("clears an emptied note and leaves an unchanged one alone", () => {
    const seen = vi.fn();
    render(<Notes value="Old alignment of 1908" onChange={seen} />);
    const box = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    expect(box.value).toBe("Old alignment of 1908");
    fireEvent.blur(box);
    expect(seen).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "  " } });
    fireEvent.blur(box);
    expect(seen.mock.calls).toEqual([[undefined]]);
  });

  it("keeps what was typed when the panel closes without the field being left", () => {
    const seen = vi.fn();
    const { unmount } = render(<Notes value={undefined} onChange={seen} />);
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Check the bridge clearance" } });
    unmount();
    expect(seen.mock.calls).toEqual([["Check the bridge clearance"]]);
  });

  it("shows a note it may not change as read only", () => {
    render(<Notes value="From the 2023 census" readOnly onChange={vi.fn()} />);
    expect((screen.getByLabelText("Notes") as HTMLTextAreaElement).readOnly).toBe(true);
  });
});
