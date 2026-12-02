import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (tr). */
export const consoleTr = {
  "console.tag.log": "Günlük",
  "console.tag.serverLog": "Sunucu",
  "console.tag.webLog": "Web uygulaması",
  "console.resize": "Konsolun yüksekliğini değiştirmek için sürükleyin",
  "settings.consoleLogs": "Günlükleri konsolda göster",
  "settings.consoleLogs.about": "Bir sorunu bulmak için sunucunun ve bu web uygulamasının günlük satırları",
  "settings.webLogLevel": "Web uygulaması günlük düzeyi",
  "settings.serverLogLevel.adminOnly":
    "Sunucu, günlük düzeyinden itibaren satır yazar. Yalnızca bir yönetici değiştirebilir.",
  "console.source.calculations": "Hesaplamalar",
  "console.run.capacity": "Kapasite testi",
  "console.run.sweep": "Ayar taraması",
  "console.run.road": "Karayolu simülasyonu",
  "console.run.calendar": "Takvim çalıştırması",
  "console.run.demand": "Talep modeli",
  "console.run.queued": "{job} sunucuyu bekliyor.",
  "console.run.running": "{job} sunucuda başladı.",
  "console.run.progress": "{job}: %{percent} tamamlandı.",
  "console.run.ready": "{job} hazır.",
  "console.run.cancelled": "{job} iptal edildi.",
  "console.run.deleted": "{job} silindi.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
