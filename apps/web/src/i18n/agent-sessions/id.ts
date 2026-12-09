import type { AgentSessionsMessages } from "./en";

/** Agent session messages (id). */
export const agentSessionsId = {
  "session.project": "Proyek tempat agen ini bekerja",
  "session.choose": "Centang satu atau beberapa proyek",
  "session.account": "Tanpa proyek: sesi akun",
  "session.help":
    "Agen hanya bekerja di proyek yang Anda centang dan tidak menjangkau proyek lain. Sesi akun tidak membaca proyek apa pun: sesi ini hanya dapat menampilkan, membuat, menyalin, dan membuka berkas proyek.",
  "session.inProject": "Proyek: {projects}",
  "session.accountBadge": "Sesi akun: hanya menampilkan, membuat, menyalin, dan membuka proyek",
} satisfies AgentSessionsMessages;
