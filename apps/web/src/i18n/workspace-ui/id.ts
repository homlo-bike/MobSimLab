import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (id). */
export const workspaceUiId = {
  "checks.menu": "Pemeriksaan",
  "checks.menuCount": "Pemeriksaan: {errors} galat, {warnings} peringatan",
  "checks.title": "Pemeriksaan semua moda",
  "checks.none":
    "Belum ada yang perlu diperiksa. Gambar jalur, rel, atau depo dan pemeriksaannya akan muncul di sini.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "seperti saat terakhir dibuka",
  "checks.ruleDetail": "Aturan: {rule} · {cite}",
  "checkRule.stop_spacing": "Jarak antarhalte",
  "checkRule.stop_near_junction": "Halte tepat sebelum persimpangan",
  "checks.customGroup": "Aturan sendiri",
  "checks.customMin": "{rule}: {what} adalah {value}, kurang dari minimum {limit}.",
  "checks.customMax": "{rule}: {what} adalah {value}, lebih dari maksimum {limit}.",
  "checkRule.brt_corridor": "Tata letak koridor BRT",
  "checks.brtSide":
    "{line}: jalur bus berada di sepanjang tepi jalan, tempat kendaraan berbelok, parkir, dan bongkar muat mengganggu. BRT Standard memberi nilai tertinggi untuk jalur di tengah jalan.",
  "checks.brtNoPassing":
    "{line}: stasiun tidak punya lajur mendahului, sehingga bus di peron menahan bus di belakangnya dan layanan ekspres tidak bisa mendahului. BRT Standard menyarankan lajur mendahului di stasiun.",
  "checkRule.stop_length": "Panjang halte untuk area naik-turunnya",
  "checkRule.step_free_stops": "Naik tanpa anak tangga di halte",
  "checks.stopShort":
    "{line}: halte {stop} panjangnya {length}, tetapi {areas} area naik-turun untuk kendaraan {vehicle} membutuhkan {need}. Bus mengantre di lajur di belakang halte.",
  "checks.stopStepUp":
    "{line}: halte {stop}: tinggi trotoar {kerb} dan lantai kendaraan {floor}, undakan naik {step}, lebih dari {limit}. Tinggikan trotoar untuk naik tanpa anak tangga.",
  "checks.stopStepDown":
    "{line}: halte {stop}: tinggi trotoar {kerb}, {step} di atas lantai kendaraan {floor}, lebih dari {limit}. Rendahkan trotoar, atau pintu tidak bisa terbuka di atasnya.",
  "checkRule.platform_width": "Lebar peron",
  "checkRule.platform_alignment": "Peron di tikungan atau tanjakan",
  "checks.platformWidthSide":
    "{mode}: peron samping selebar {width}, lebih sempit dari minimum {min} ({stations}). Orang yang menunggu berdesakan di zona bahaya di tepi. Lebarkan di Aturan desain.",
  "checks.platformWidthIsland":
    "{mode}: peron pulau selebar {width}, lebih sempit dari minimum {min} ({stations}). Orang yang menunggu berdesakan di zona bahaya di tepi. Lebarkan di Aturan desain.",
  "checkRule.transfer_walk": "Jalan kaki transfer",
  "checks.transferWalk":
    "{a} dan {b} bersilangan, tetapi halte terdekat mereka, {from} dan {to}, berjarak {distance}, lebih dari {limit}: penumpang yang berganti jalur berjalan jauh. Tempatkan halte setiap jalur di dekat persilangan.",
  "checks.spacingShort":
    "{line}: halte {from} dan {to} berjarak {distance}, lebih dekat dari jarak terpendek {limit}.",
  "checks.spacingLong":
    "{line}: halte {from} dan {to} berjarak {distance}, lebih jauh dari jarak terpanjang {limit}.",
  "checkRule.curve_radius": "Jari-jari lengkung",
  "checkRule.gradient": "Kelandaian maksimum",
  "checkRule.platform_length": "Panjang peron untuk kereta terpanjang",
  "checkRule.track_clearance": "Jarak antarjalur",
  "checkRule.switch_placement": "Wesel di jalur lurus dan datar",
  "checkRule.signal_spacing": "Jarak sinyal dan jarak pengereman",
  "checkRule.level_crossings": "Perlintasan sebidang",
  "checkRule.terminus_turnback": "Putar balik di ujung jalur",
  "checkRule.stabling_length": "Panjang jalur simpan",
  "checkRule.street_running": "Trem di lalu lintas jalan",
  "checkRule.cycling_and_rails": "Pesepeda dan rel trem",
  "checkRule.dedicated_lanes": "Bus di lalu lintas jalan",
  "checkRule.line_directness": "Rute langsung",
  "checkRule.swept_path": "Lintasan sapuan di belokan dan halte",
  "checks.streetLine": "Jalur jalan · {name}",
  "checks.railway": "Rel",
  "checks.depot": "Depo · {name}",
  "undo.undo": "Urungkan",
  "undo.redo": "Ulangi",
  "tour.checks.title": "Pemeriksaan",
  "tour.checks.body":
    "Lonceng menampilkan pemeriksaan semua moda, galat lebih dulu: jalur jalan, rel, depo, dan jalur plugin. Pilih salah satu untuk melihat letaknya.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab berjalan di komputer ini. Sebagai gantinya, Anda dapat menghubungkan aplikasi ini ke server MobSimLab yang berjalan di latar belakang, seperti server Docker.",
  "settings.server.address": "Alamat server",
  "settings.server.connect": "Hubungkan",
  "settings.server.note":
    "Aplikasi memeriksa server dan bertanya sebelum beralih. Proyek di komputer ini tetap di sini: pindahkan dengan menyimpannya sebagai file .mslab. Anda bisa kembali di Pengaturan aplikasi (⌘, atau Ctrl+,).",
} satisfies WorkspaceUiMessages;
