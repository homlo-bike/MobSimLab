import type { LiveMessages } from "./en";

/** Presence and live change messages (sw). */
export const liveSw = {
  "live.title": "Pia katika mradi huu",
  "live.people": "Pia katika mradi huu: {count}",
  "live.selected": "Kilichochaguliwa: {object}",
  "live.agentFor": "{client}, wakala wa {name}",
  "live.agentTool": "Zana ya mwisho: {tool}",
  "live.goTo": "Nenda mahali {name} anafanya kazi",
  "live.otherData": "data ya mradi",
  "live.changed": "{who} amehifadhi toleo jipya ({drawing}). Sasa linaonyeshwa.",
} satisfies LiveMessages;
