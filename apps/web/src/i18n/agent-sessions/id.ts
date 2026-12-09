import type { AgentSessionsMessages } from "./en";

/** Agent session messages (id). */
export const agentSessionsId = {
  "session.project": "Proyek",
  "session.choose": "Pilih proyek",
  "session.account": "Tanpa proyek: sesi akun",
  "session.help":
    "Agen hanya bekerja di proyek ini dan tidak menjangkau proyek Anda yang lain. Sesi akun tidak membaca proyek apa pun: sesi ini hanya dapat menampilkan, membuat, menyalin, dan membuka berkas proyek. Untuk bekerja di proyek lain, hubungkan sesi baru di sana.",
  "session.inProject": "Proyek: {project}",
  "session.accountBadge": "Sesi akun: hanya menampilkan, membuat, menyalin, dan membuka proyek",
} satisfies AgentSessionsMessages;
