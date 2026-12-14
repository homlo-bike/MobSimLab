/**
 * English messages of the Map data view in the GIS tab (apps/web/src/features/geodata): the OpenStreetMap and
 * elevation imports of the project area. Merged into each language's dictionary like the editor messages;
 * every language has its own file next to this one.
 */
export const geodataEn = {
  "gis.dataView": "Map data",
  "data.title": "Map data",
  "data.intro":
    "OpenStreetMap and elevation for this project, kept with the project. The street, railway, building, water and terrain tools read them instead of asking OpenStreetMap and the elevation server every time.",
  "data.osm": "OpenStreetMap",
  "data.dem": "Elevation",
  "data.notImported": "Not imported yet.",
  "data.imported": "Imported {date}",
  "data.dataDate": "data of {date}",
  "data.outside": "The drawing now reaches outside the imported area. Refresh to import the new area.",
  "data.method": "Get the data from",
  "data.method.overpass": "Overpass (areas up to {max} km²)",
  "data.method.geofabrik": "Geofabrik",
  "data.method.upload": "An .osm.pbf file",
  "data.region": "Region",
  "data.regionsLoading": "Looking up regions…",
  "data.noRegions": "No Geofabrik region holds the whole area.",
  "data.planned": "Keep planned roads (proposed and under construction)",
  "data.import": "Import",
  "data.refresh": "Refresh",
  "data.chooseFile": "Choose an .osm.pbf file (up to {max} MB)",
  "data.cancel": "Cancel",
  "data.queued": "Waiting for another import to finish…",
  "data.step.download": "Downloading…",
  "data.step.downloadN": "Downloading {done} of {total}…",
  "data.step.merge": "Joining the tiles…",
  "data.step.extract": "Cutting out the project area…",
  "data.step.database": "Writing to the database…",
  "data.failed": "The last import failed: {error}",
  "data.cancelled": "The last import was cancelled.",
  "data.counts": "{roads} roads, {rails} railways, {buildings} buildings, {stops} stops",
  "data.demFacts": "Copernicus GLO-30, {res} m grid, heights within ±{acc} m",
  "data.demNoData": "{n} of the area's 1° cells have no elevation data (open sea).",
  "data.tooLarge":
    "The area is {area} km², more than Overpass is used for. Pick a Geofabrik region or upload a file.",
  "data.readOnly": "Owners and Editors can import data.",
  "data.licence": "© OpenStreetMap contributors, ODbL 1.0",
  "data.own": "Your own elevation grid",
  "data.ownIntro":
    "A GeoTIFF of heights in metres, such as a LiDAR terrain model. Where it has heights, it is used before GLO-30.",
  "data.ownFacts": "{res} m grid, {crs}",
  "data.ownAccuracy": "heights within ±{acc} m",
  "data.ownCrs": "Coordinate system, if the file does not name it (EPSG code, PROJ or WKT)",
  "data.ownSource": "Source",
  "data.ownLicence": "Licence",
  "data.ownAccuracyField": "Vertical accuracy (m)",
  "data.ownChoose": "Choose a GeoTIFF file (up to {max} MB)",
  "data.ownReplace": "Replace with another GeoTIFF (up to {max} MB)",
  "data.remove": "Remove",
  "area.title": "Project area",
  "area.import.queued": "{what}: import started",
  "area.import.current": "{what}: already imported",
  "area.import.failed": "{what}: could not start. {reason}",
  "area.seeMapData": "Follow the imports in GIS, Map data.",
  "area.country": "Country: {name}.",
  "area.crossesBorder": "The area crosses a border: {countries}. Holidays and prices use {name}.",
  "data.liveNotice":
    "{tiles} map tiles and {heights} heights came live from outside the project's imported data. They are kept for the project now; extend the import to cover the whole drawing.",
  "data.extendImport": "Extend the import in Map data",
  "data.liveNoImport":
    "No map data is imported for this project yet: {tiles} map tiles and {heights} heights were read live and are kept for the project now. Import the map data so the tools do not depend on the live services.",
  "data.startImport": "Import map data",
  "data.hideLive": "Hide",
  "data.check": "Check data",
  "data.checking": "Checking downloads…",
  "data.complete": "All downloaded data is complete.",
  "data.missing": "{n} pieces are missing or damaged: {list}",
  "data.incomplete": "Incomplete: {n} of {total} pieces missing",
  "data.fetchMissing": "Fetch missing",
};

/** A language's Map data messages: every key of the English ones. */
export type GeodataMessages = Record<keyof typeof geodataEn, string>;
