/**
 * English messages of presence and live changes in a shared project (apps/web/src/collab). Merged into each
 * language's dictionary like the comment messages; every language has its own file next to this one.
 */
export const liveEn = {
  "live.title": "Also in this project",
  "live.people": "Also in this project: {count}",
  "live.selected": "Selected: {object}",
  "live.agentFor": "{client}, agent for {name}",
  "live.agentTool": "Last tool: {tool}",
  "live.goTo": "Go to where {name} is working",
  "live.otherData": "project data",
  "live.changed": "{who} saved a new version ({drawing}). It is shown now.",
};

/** A language's live messages: every key of the English ones. */
export type LiveMessages = Record<keyof typeof liveEn, string>;
