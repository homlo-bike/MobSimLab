import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Num } from "../src/features/railways/panelControls";
import { ruleRange } from "../src/workspace/preferences";

afterEach(cleanup);

/** The field as the station panel uses it: the value comes back from the drawing after each change. */
function Length({ seen }: { seen: (v: number) => void }) {
  const [v, setV] = useState(120);
  return (
    <Num
      label="Platform length"
      unit="m"
      min={20}
      plausible={ruleRange("platform_length_m", "regional_rail")}
      value={v}
      onChange={(x) => {
        seen(x);
        setV(x);
      }}
    />
  );
}

describe("a number of the railway panel (#327)", () => {
  it("keeps what is typed: 220 typed over a selection stays 220, not 2020", () => {
    const seen = vi.fn();
    render(<Length seen={seen} />);
    const field = screen.getByRole("spinbutton", { name: "Platform length" }) as HTMLInputElement;
    // The first digit is below the minimum of 20 m: it stays as typed and is not raised to 20 under the cursor.
    fireEvent.change(field, { target: { value: "2" } });
    expect(field.value).toBe("2");
    expect(seen).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "22" } });
    fireEvent.change(field, { target: { value: "220" } });
    expect(field.value).toBe("220");
    expect(seen).toHaveBeenLastCalledWith(220);
  });

  it("holds a number below the minimum at the minimum once the field is left", () => {
    const seen = vi.fn();
    render(<Length seen={seen} />);
    const field = screen.getByRole("spinbutton", { name: "Platform length" }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.blur(field);
    expect(seen).toHaveBeenLastCalledWith(20);
    expect(field.value).toBe("20");
  });

  it("flags a value outside the assumption library's range without refusing it", () => {
    const [, high] = ruleRange("platform_length_m", "regional_rail")!;
    render(<Length seen={() => {}} />);
    const field = screen.getByRole("spinbutton", { name: "Platform length" }) as HTMLInputElement;
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(field, { target: { value: String(high * 5) } });
    expect(field.value).toBe(String(high * 5));
    expect(screen.getByRole("status").textContent).toContain("Outside the assumption library's range");
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });
});
