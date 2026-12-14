import { render, type RenderOptions } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { JobLines, JobsProvider } from "../src/shell/jobs";

/** Purpose: a part of the page with the long jobs it starts shown as the message console shows them. */
export function WithJobs({ children }: { children: ReactNode }) {
  return (
    <JobsProvider>
      {children}
      <ol>
        <JobLines />
      </ol>
    </JobsProvider>
  );
}

/** Purpose: `render`, with the jobs the part starts shown as console lines. */
export function renderWithJobs(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  return render(ui, { ...options, wrapper: WithJobs });
}
