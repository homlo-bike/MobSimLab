import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (id). */
export const agentExtrasId = {
  "agentx.settings": "Pengaturan",
  "agentx.projects": "Proyek",
  "agentx.accessHelp":
    "Apa yang boleh dilakukan agen ini di proyek Anda. Agen tidak pernah mendapat lebih dari peran Anda sendiri. Hanya baca: membaca, tetapi tidak mengubah apa pun dan tidak memulai run. Tersembunyi: tidak melihat proyek. Proyek yang dibuat agen sendiri tetap terbuka baginya.",
  "agentx.default": "Proyek lain",
  "agentx.access.write": "Pakai dan ubah",
  "agentx.access.read": "Hanya baca",
  "agentx.access.none": "Tersembunyi",
  "agentx.addProject": "Pilih proyek",
  "agentx.add": "Tambah",
  "agentx.remove": "Hapus",
  "agentx.limits": "Batas harian",
  "agentx.runsPerDay": "Run per hari",
  "agentx.computePerDay": "Menit worker per hari",
  "agentx.noLimit": "Tanpa batas",
  "agentx.used": "Dalam 24 jam terakhir: {runs} run, {minutes} menit worker.",
  "agentx.save": "Simpan",
  "agentx.saved": "Tersimpan.",
  "agentx.access.propose": "Usulkan perubahan",
  "agentx.proposeHelp":
    "Usulkan perubahan: yang diubah agen pada bagian tersimpan proyek menunggu sebagai usulan untuk Anda terima atau tolak. Perubahan lain ditolak.",
  "agentx.changes": "Perubahan",
  "agentx.noChanges": "Agen ini tidak mengubah apa pun dalam 30 hari terakhir.",
  "agentx.session": "{project}, {from} sampai {to}",
  "agentx.sessionParts": "Diubah: {parts}",
  "agentx.undo": "Urungkan",
  "agentx.undone": "Diurungkan",
  "agentx.undoConflict":
    "Seseorang menyimpan {parts} setelah agen. Tetap urungkan juga mengganti perubahan sesudahnya itu.",
  "agentx.undoAnyway": "Tetap urungkan",
  "agentx.undoDone": "Diurungkan: {parts}.",
  "agentx.proposals": "Usulan dari agen",
  "agentx.proposal": "{client} mengusulkan perubahan pada {project}",
  "agentx.more": "Perubahan lain yang tidak ditampilkan: {count}",
  "agentx.partConflict": "Seseorang menyimpan ini sejak agen mulai darinya.",
  "agentx.accept": "Terima",
  "agentx.reject": "Tolak",
  "agentx.acceptConflict":
    "Seseorang menyimpan {parts} sejak agen mulai. Tetap terima mengganti perubahan itu.",
  "agentx.acceptAnyway": "Tetap terima",
  "agentx.acceptDone": "Tersimpan: {parts}.",
  "agentx.rejected": "Ditolak. Tidak ada yang disimpan.",
  "agentx.op.added": "ditambahkan",
  "agentx.op.removed": "dihapus",
  "agentx.teams": "Tim di obrolan agen",
  "agentx.teamsHelp":
    "Nama tim untuk agen ini, dipisahkan koma, misalnya tram atau depots. Menulis @tram di obrolan agen menyebut setiap agen dalam tim itu.",
} satisfies AgentExtrasMessages;
