import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ig). */
export const consoleIg = {
  "console.tag.log": "Ndekọ",
  "console.tag.serverLog": "Sava",
  "console.tag.webLog": "Ngwa weebụ",
  "console.resize": "Dọrọ ka ịgbanwe ogo njikwa",
  "settings.consoleLogs": "Gosi ndekọ na njikwa",
  "settings.consoleLogs.about": "Ahịrị ndekọ nke sava na nke ngwa weebụ a, iji chọta nsogbu",
  "settings.webLogLevel": "Ọkwa ndekọ ngwa weebụ",
  "settings.serverLogLevel.adminOnly":
    "Sava na-ede ahịrị site n'ọkwa ndekọ ya. Ọ bụ naanị onye nchịkwa nwere ike ịgbanwe ya.",
  "console.source.calculations": "Ngụkọ",
  "console.run.capacity": "Nnwale ike",
  "console.run.sweep": "Usoro ntọala",
  "console.run.road": "Ịṅomi okporo ụzọ",
  "console.run.calendar": "Ọrụ kalenda",
  "console.run.demand": "Ụdị ọchịchọ",
  "console.run.queued": "{job} na-echere sava.",
  "console.run.running": "{job} amalitela na sava.",
  "console.run.progress": "{job}: emechara {percent}%.",
  "console.run.ready": "{job} adịla njikere.",
  "console.run.cancelled": "Akagbuola {job}.",
  "console.run.deleted": "Ehichapụla {job}.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
