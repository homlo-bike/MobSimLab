import { screen } from "@testing-library/react";
import { JobsProvider } from "../src/shell/jobs";
import type { ReactElement } from "react";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";

/** A part of the page inside a message console that is on, as in a project, with the console under it. */
export function withConsole(ui: ReactElement) {
  return (
    <MessageConsoleProvider on kinds={undefined} agents={false}>
      <JobsProvider>
        {ui}
        <MessageConsole />
      </JobsProvider>
    </MessageConsoleProvider>
  );
}

/** Everything the message console says now. */
export const consoleText = () => screen.getByRole("log").textContent ?? "";
