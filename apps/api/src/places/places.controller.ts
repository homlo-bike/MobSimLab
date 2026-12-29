import { BadRequestException, Controller, Get, HttpException, Query } from "@nestjs/common";
import { z } from "zod";
import { GeocoderError, PhotonClient } from "../gateway/photon.client";
import { Waiting } from "../gateway/waiting";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { MapRateLimit } from "../iam/rate-limit.service";

/** Where the place names come from, shown under the results (C-09). */
export const PLACES_SOURCE = {
  name: "Photon (komoot)",
  url: "https://photon.komoot.io",
  licence: "Data © OpenStreetMap contributors, ODbL",
} as const;

const searchQuery = z.object({
  q: z.string().trim().min(2).max(200),
  lang: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  lat: z.coerce.number().min(-89.999).max(89.999).optional(),
  limit: z.coerce.number().int().min(1).max(10).default(6),
  /** "1": the search is for an area to work on, so towns and regions come before streets of the same name. */
  areas: z.enum(["0", "1"]).optional(),
});

/** Purpose: `first` and then what `rest` adds to it, at most `limit` places. */
export function settlementsFirst<T extends { name: string; lonLat: [number, number] }>(
  first: T[],
  rest: T[],
  limit: number,
): T[] {
  const key = (p: T) => `${p.name}|${p.lonLat[0].toFixed(4)}|${p.lonLat[1].toFixed(4)}`;
  const seen = new Set<string>();
  return [...first, ...rest].filter((p) => !seen.has(key(p)) && !!seen.add(key(p))).slice(0, limit);
}

/**
 * The map's place search: towns, streets, stations and addresses from OpenStreetMap through the Photon
 * geocoder. Members only: uncached searches cost requests to the provider.
 */
@ApiTag("Places", "Searching for places by name.")
@Controller("api/places")
export class PlacesController {
  /** Each person's share of the requests to the geocoder. */
  private readonly waiting = new Waiting();

  constructor(private readonly photon: PhotonClient) {}

  /**
   * Purpose: places matching a text, best first, nearer the map centre when given.
   * Inputs: ?q=&lang=&lon=&lat=&limit=&areas= (areas=1: towns and regions first; a search for "Al Kiswah" from
   * Amman found only a street there, not the town near Damascus; Syria test, bug 45). Output: { places: [{ name, context, kind, lonLat, bbox }], source }.
   */
  @Get("search")
  @ApiDoc({
    summary: "Places matching a text, best first, nearer the map centre when given",
    description:
      "Query: `q`, `lang`, `lon`, `lat` (the map centre), `limit`, and `areas=1` to list towns and regions first.",
    returns: "{ places: [{ name, context, kind, lonLat, bbox }], source }.",
    query: searchQuery,
  })
  @Requires("instance.read")
  @MapRateLimit()
  async search(@Query() query: unknown) {
    const r = searchQuery.safeParse(query);
    if (!r.success) throw new BadRequestException(z.prettifyError(r.error));
    const { q, lang, lon, lat, limit, areas } = r.data;
    const near: [number, number] | undefined =
      lon !== undefined && lat !== undefined ? [lon, lat] : undefined;
    try {
      const all = this.waiting.run(() => this.photon.search(q, { lang, near, limit }));
      if (areas !== "1") return { places: await all, source: PLACES_SOURCE };
      // Towns and regions are asked for on their own: among everything of that name, the nearest street wins.
      const settlements = this.waiting.run(() =>
        this.photon.search(q, { lang, near, limit: Math.min(limit, 4), settlements: true }),
      );
      // Without the settlements the search still answers.
      const [first, rest] = await Promise.all([settlements.catch(() => []), all]);
      return { places: settlementsFirst(first, rest, limit), source: PLACES_SOURCE };
    } catch (e) {
      if (e instanceof GeocoderError)
        throw new HttpException("Place search is unavailable right now", e.status);
      throw e;
    }
  }
}
