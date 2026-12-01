/**
 * The order imports run in. Imports that read shared downloads (a Geofabrik region, elevation cells) or an
 * uploaded file run one after another, as before. An Overpass import spends most of its time waiting for
 * OpenStreetMap's server, sometimes for many minutes, so it only waits for its own project's imports: a slow
 * download in one project no longer holds up every other project (Syria test, bug 42).
 */
export type ImportLane = "shared" | "own";

export class ImportLanes {
  /** The last import of the shared lane. */
  private shared: Promise<void> = Promise.resolve();
  /** The last import of each project. */
  private readonly byProject = new Map<string, Promise<void>>();
  /** Every import not finished yet. */
  private readonly open = new Set<Promise<void>>();

  /**
   * Purpose: run `job` after the project's earlier imports and, in the shared lane, after the shared lane's.
   * Inputs: the project, the lane, and the job. A job that throws does not stop the ones after it.
   * Side effects: the job runs later, on its own.
   */
  add(projectId: string, lane: ImportLane, job: () => Promise<void>): void {
    const before = [this.byProject.get(projectId), lane === "shared" ? this.shared : undefined];
    const run = Promise.all(before)
      .then(job)
      .catch(() => undefined);
    if (lane === "shared") this.shared = run;
    this.byProject.set(projectId, run);
    this.open.add(run);
    void run.finally(() => {
      this.open.delete(run);
      if (this.byProject.get(projectId) === run) this.byProject.delete(projectId);
    });
  }

  /** Purpose: wait until every import added so far, and any added meanwhile, has run (tests). */
  async idle(): Promise<void> {
    while (this.open.size) await Promise.allSettled([...this.open]);
  }
}
