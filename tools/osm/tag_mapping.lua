-- MobSimLab OSM tag mapping, version 1 (06-gis §2.2; version 0 was Spike S3).
-- Pure data: which tags select a feature class and which tags are kept as columns.
-- Reviewed like any other data file. Version 1 adds the places the benefit tables count (kindergartens,
-- doctors, healthcare=*), the coastline (sea for the Schematic tab), bridges and tunnels, and planned roads
-- (proposed, construction) when an import asks for them. Version 2 keeps railways under construction, disused,
-- abandoned and preserved, so the overview of existing railways shows the same lines as the railway tiles.
-- Version 3 (2026-12-24) keeps only what the app reads: points of interest of the classes the tools ask for
-- (schools and other education, hospitals and other health care), reservoirs of the land use, the rivers, canals
-- and river areas of the waterways, and no barriers, places or bridge and tunnel records. The tables stay, empty.
return {
  version = 3,
  road = {
    key = 'highway',
    exclude = { proposed = true, construction = true, abandoned = true, platform = true, raceway = true },
    -- Left out unless the import includes planned roads (MOBSIMLAB_OSM_PLANNED=1).
    planned = { proposed = true, construction = true },
  },
  rail = {
    key = 'railway',
    values = { rail = true, light_rail = true, subway = true, tram = true, narrow_gauge = true,
               monorail = true, funicular = true },
    keep = { 'usage', 'service', 'gauge', 'electrified', 'voltage', 'frequency', 'maxspeed', 'tracks' },
    -- Lines not in use as `railway=<status>` (the kind in `<status>=<kind>`): kept with their status.
    statuses = { construction = true, disused = true, abandoned = true, preserved = true },
  },
  pt = {
    -- (key, value or true for any value)
    match = { { 'public_transport', true }, { 'highway', 'bus_stop' }, { 'railway', 'station' },
              { 'railway', 'halt' }, { 'railway', 'tram_stop' }, { 'railway', 'platform' },
              { 'amenity', 'bus_station' } },
  },
  poi = {
    -- (key, value or true, class); the first match wins. Only the classes the benefit tables read
    -- (apps/api/src/geodata/geodata-reader.ts `places`).
    match = {
      { 'amenity', 'school', 'education' }, { 'amenity', 'kindergarten', 'education' },
      { 'amenity', 'university', 'education' }, { 'amenity', 'college', 'education' },
      { 'amenity', 'hospital', 'health' }, { 'amenity', 'clinic', 'health' },
      { 'amenity', 'doctors', 'health' }, { 'healthcare', 'hospital', 'health' },
      { 'healthcare', 'clinic', 'health' }, { 'healthcare', 'centre', 'health' },
      { 'healthcare', 'doctor', 'health' },
    },
  },
  -- Land use the water reader takes as water (`water`).
  landuse = { values = { reservoir = true } },
  -- Waterways the water reader takes (`water`); water areas and the coastline are all kept.
  waterway = { values = { river = true, canal = true, riverbank = true } },
}
