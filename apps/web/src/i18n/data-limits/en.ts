/**
 * English messages of Administration → Data limits (apps/web/src/admin/DataLimitsAdmin.tsx). Merged into each
 * language's dictionary; every language has its own file next to this one.
 */
export const dataLimitsEn = {
  "dl.tab": "Data limits",
  "dl.intro":
    "How large a project area, its map data and uploaded files may be; a change applies at once, without a restart. Limits that protect the server itself, such as memory and timeouts, stay in the server's settings.",
  "dl.osmMaxAreaKm2": "OSM import area",
  "dl.osmPbfMaxMb": "OSM file size",
  "dl.areaMaxMb": "Project area data",
  "dl.demMaxAreaKm2": "Elevation import area",
  "dl.demUploadMaxMb": "Elevation file size",
  "dl.populationMaxAreaKm2": "Population import area",
  "dl.populationUploadMb": "Population file size",
  "dl.mslabMaxMb": "Project file size",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "In force: {value} {unit}, set here.",
  "dl.inForceDefault": "In force: {value} {unit}, the server default.",
  "dl.serverDefault": "Server default: {value} ({env}).",
  "dl.range": "Allowed: {min} to {max}.",
  "dl.emptyHint":
    "Leave a field empty to use the server default. A whole country at full detail needs tens of gigabytes: draw corridors as Main roads and railways only.",
};

/** A language's messages of Data limits: every key of the English ones. */
export type DataLimitsMessages = Record<keyof typeof dataLimitsEn, string>;
