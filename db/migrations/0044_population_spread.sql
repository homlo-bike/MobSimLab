-- 0044: a population point's people spread over the cells within a radius (bug O89, plan approved 2026-12-14).
-- IOM DTM and similar files give one point per community; with all its people in the one cell holding the point, a
-- station catchment counts all of them or none. A point with spread_m spreads its people over the cells within that
-- many metres, on buildings where the project's map data has them. Null or 0: the cell holding the point, as before.

ALTER TABLE geo.population_feature
  ADD COLUMN spread_m real CHECK (spread_m IS NULL OR (spread_m >= 0 AND spread_m <= 5000));

-- A population file an agent proposes to upload (an agent set to propose its changes): kept with the proposal part
-- until the person accepts it (the upload then runs as theirs) or rejects it.
ALTER TABLE agent.proposal_part
  ADD COLUMN file bytea;
