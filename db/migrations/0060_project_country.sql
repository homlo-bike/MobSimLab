-- 0060: one country per project. Before, the country was worked out again from the project area each time
-- (projects/area-facts.ts), the Calendar kept its own for the holidays and the cost tables their own; a project
-- without an area had none until one was drawn. Now the project keeps its country and where it came from:
-- 'first_item' (the country of the first thing drawn), 'area' (the main country of the project area), or
-- 'planner' (chosen in Project preferences). Projects with an area get it from the area's next look-up.

ALTER TABLE project.project
  ADD COLUMN country text CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN country_source text CHECK (country_source IN ('first_item', 'area', 'planner')),
  ADD CONSTRAINT project_country_with_source CHECK ((country IS NULL) = (country_source IS NULL));
