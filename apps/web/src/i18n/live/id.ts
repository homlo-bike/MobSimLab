import type { LiveMessages } from "./en";

/** Presence and live change messages (id). */
export const liveId = {
  "live.title": "Juga di proyek ini",
  "live.people": "Juga di proyek ini: {count}",
  "live.selected": "Dipilih: {object}",
  "live.agentFor": "{client}, agen untuk {name}",
  "live.agentTool": "Alat terakhir: {tool}",
  "live.goTo": "Buka tempat {name} sedang bekerja",
  "live.otherData": "data proyek",
  "live.changed": "{who} menyimpan versi baru ({drawing}). Versi itu kini ditampilkan.",
} satisfies LiveMessages;
