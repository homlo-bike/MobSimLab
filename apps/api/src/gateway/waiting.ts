import { HttpException, HttpStatus } from "@nestjs/common";
import { currentLogContext } from "../logging/context";

/**
 * How many requests of one person may wait for an outside service at once. The web app keeps at most three map
 * requests under way per page, so several open tabs stay well below this.
 */
export const MAX_WAITING_PER_PERSON = 12;

/**
 * Keeps one person from filling the line for an outside service (code review S4). The services are asked one
 * request at a time, so a script that asks for hundreds of uncached map tiles would make everyone else wait
 * behind it. A person's requests above the limit are refused with 429 until some of theirs are answered;
 * answers that need no outside request are not counted.
 */
export class Waiting {
  private readonly counts = new Map<string, number>();

  constructor(private readonly max = MAX_WAITING_PER_PERSON) {}

  /**
   * Purpose: run a request to an outside service for the person whose request is being handled.
   * Output: the request's answer. Throws 429 when the person already has `max` requests waiting. Work outside
   * a person's request (jobs, start-up) is never refused.
   */
  async run<T>(request: () => Promise<T>): Promise<T> {
    const who = currentLogContext()?.userId;
    if (!who) return request();
    const n = this.counts.get(who) ?? 0;
    if (n >= this.max)
      throw new HttpException("too many requests, please wait a moment", HttpStatus.TOO_MANY_REQUESTS);
    this.counts.set(who, n + 1);
    try {
      return await request();
    } finally {
      const left = (this.counts.get(who) ?? 1) - 1;
      if (left > 0) this.counts.set(who, left);
      else this.counts.delete(who);
    }
  }
}
