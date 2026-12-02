import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (id). */
export const consoleId = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "Aplikasi web",
  "console.resize": "Seret untuk mengubah tinggi konsol",
  "settings.consoleLogs": "Tampilkan log di konsol",
  "settings.consoleLogs.about": "Baris log server dan aplikasi web ini, untuk melacak masalah",
  "settings.webLogLevel": "Tingkat log aplikasi web",
  "settings.serverLogLevel.adminOnly":
    "Server menulis baris mulai dari tingkat lognya. Hanya administrator yang dapat mengubahnya.",
  "console.source.calculations": "Perhitungan",
  "console.run.capacity": "Uji kapasitas",
  "console.run.sweep": "Rangkaian pengaturan",
  "console.run.road": "Simulasi jalan",
  "console.run.calendar": "Jalankan kalender",
  "console.run.demand": "Model permintaan",
  "console.run.queued": "{job} menunggu server.",
  "console.run.running": "{job} dimulai di server.",
  "console.run.progress": "{job}: {percent}% selesai.",
  "console.run.ready": "{job} sudah siap.",
  "console.run.cancelled": "{job} dibatalkan.",
  "console.run.deleted": "{job} dihapus.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
