import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectGuide, GUIDE_APPS, guideSetup, TOKEN_PLACEHOLDER } from "../src/agents/ConnectGuide";

const URL = "https://msl.example.org/mcp";

afterEach(cleanup);

describe("connect guide", () => {
  it("gives Claude and ChatGPT only the address, since they sign in by themselves", () => {
    expect(guideSetup("claude", URL, "msl_pat_x")).toBe(URL);
    expect(guideSetup("chatgpt", URL, "msl_pat_x")).toBe(URL);
  });

  it("puts the address and token into each header-based setup", () => {
    expect(guideSetup("claudeCode", URL, "msl_pat_x")).toBe(
      `claude mcp add --transport http mobsimlab ${URL} --header "Authorization: Bearer msl_pat_x"`,
    );
    expect(JSON.parse(guideSetup("geminiCli", URL, "msl_pat_x"))).toEqual({
      mcpServers: { mobsimlab: { httpUrl: URL, headers: { Authorization: "Bearer msl_pat_x" } } },
    });
    const opencode = JSON.parse(guideSetup("opencode", URL, "msl_pat_x"));
    expect(opencode.mcp.mobsimlab).toEqual({
      type: "remote",
      url: URL,
      oauth: false,
      headers: { Authorization: "Bearer msl_pat_x" },
    });
    expect(guideSetup("other", URL, "msl_pat_x")).toBe(`${URL}\nAuthorization: Bearer msl_pat_x`);
  });

  it("shows a placeholder where no token was just created", () => {
    expect(guideSetup("claudeCode", URL, null)).toContain(`Bearer ${TOKEN_PLACEHOLDER}`);
  });

  it("has a tab per app and shows the chosen app's setup", () => {
    render(<ConnectGuide mcpUrl={URL} token={null} />);
    expect(screen.getAllByRole("tab")).toHaveLength(GUIDE_APPS.length);
    expect(screen.getByTestId("connect-guide-setup").textContent).toBe(URL);
    fireEvent.click(screen.getByRole("tab", { name: "Gemini CLI" }));
    expect(screen.getByRole("tab", { name: "Gemini CLI" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("connect-guide-setup").textContent).toContain('"httpUrl"');
    expect(screen.getByText("Add this to ~/.gemini/settings.json.")).toBeTruthy();
  });

  it("copies the shown setup", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<ConnectGuide mcpUrl={URL} token="msl_pat_x" />);
    fireEvent.click(screen.getByRole("tab", { name: "Claude Code" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy setup" }));
    expect(writeText).toHaveBeenCalledWith(guideSetup("claudeCode", URL, "msl_pat_x"));
    await screen.findByText("Copied");
    vi.unstubAllGlobals();
  });
});
