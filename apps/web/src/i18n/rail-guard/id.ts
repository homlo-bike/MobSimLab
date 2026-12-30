import type { RailGuardMessages } from "./en";

/** Rail guard messages (id). */
export const railGuardId = {
  "railGuard.title": "Penyimpanan jalur kereta oleh agen",
  "railGuard.help":
    "Aturan yang wajib dipatuhi setiap agen yang menyimpan jalur kereta secara langsung. Penyimpanan seseorang tidak pernah ditahan, begitu pula agen yang mengusulkan perubahannya untuk ditinjau.",
  "railGuard.tracks": "Jalur terlindungi",
  "railGuard.tracksHelp":
    "Id jalur yang tidak boleh diubah atau dihapus agen, dan agen tidak boleh menambah, mengubah, atau menghapus wesel di atasnya. Pisahkan dengan koma; kosong: tidak ada.",
  "railGuard.move": "Pergeseran wesel terbesar dalam satu penyimpanan, m",
  "railGuard.moveHelp": "Kosong: tanpa batas.",
  "railGuard.cooldown": "Jeda setelah seseorang menyimpan jalur kereta, menit",
  "railGuard.cooldownHelp":
    "Selama waktu ini setelah seseorang menyimpan, agen tidak boleh menyimpan jalur kereta. Kosong: tanpa jeda.",
  "railGuard.saved": "Aturan disimpan.",
  "railGuard.owners": "Hanya Pemilik proyek yang mengubah aturan ini.",
  "railGuard.badTracks": "Id jalur adalah bilangan bulat yang dipisahkan koma.",
} satisfies RailGuardMessages;
