-- 0043: the AI model of an agent session (ADR-0035, product owner 2026-12-10). A person writes the model of each of
-- their agent sessions in Connected agents, such as Gemini; the app then shows the session as "name (model)", such
-- as "bus n4 (Gemini)". Empty means no model is shown.

ALTER TABLE agent.connection
  ADD COLUMN model text CHECK (model IS NULL OR char_length(model) BETWEEN 1 AND 40);
