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
} satisfies AgentExtrasMessages;
