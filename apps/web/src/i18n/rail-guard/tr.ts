import type { RailGuardMessages } from "./en";

/** Rail guard messages (tr). */
export const railGuardTr = {
  "railGuard.title": "Ajanların demiryolu kayıtları",
  "railGuard.help":
    "Demiryolunu doğrudan kaydeden her ajanın uyması gereken kurallar. Bir kişinin kendi kayıtları ve değişikliklerini incelemeye öneren ajanlar hiçbir zaman engellenmez.",
  "railGuard.tracks": "Korunan hatlar",
  "railGuard.tracksHelp":
    "Ajanların değiştiremeyeceği veya kaldıramayacağı, üzerinde makas ekleyemeyeceği, değiştiremeyeceği veya kaldıramayacağı hat kimlikleri. Virgülle ayırın; boş: yok.",
  "railGuard.move": "Bir kayıtta en fazla makas kaydırma, m",
  "railGuard.moveHelp": "Boş: sınır yok.",
  "railGuard.cooldown": "Bir kişinin demiryolu kaydından sonra bekleme, dakika",
  "railGuard.cooldownHelp":
    "Bir kişi kaydettikten sonra bu süre boyunca ajanlar demiryolunu kaydedemez. Boş: bekleme yok.",
  "railGuard.saved": "Kurallar kaydedildi.",
  "railGuard.owners": "Bu kuralları yalnızca projenin sahipleri değiştirir.",
  "railGuard.badTracks": "Hat kimlikleri virgülle ayrılmış tam sayılardır.",
} satisfies RailGuardMessages;
