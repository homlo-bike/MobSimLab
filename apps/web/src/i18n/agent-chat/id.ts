import type { AgentChatMessages } from "./en";

/** Agent chat messages (id). */
export const agentChatId = {
  "agentChat.tab": "Agen",
  "agentChat.empty":
    "Belum ada pesan. Agen yang bekerja untuk Anda di proyek ini menulis di sini dan membaca tulisan Anda.",
  "agentChat.placeholder": "Tulis ke agen Anda di proyek ini",
  "agentChat.send": "Kirim",
  "agentChat.you": "Anda",
  "agentChat.private": "Hanya Anda dan agen Anda di proyek ini yang melihat obrolan ini.",
  "agentChat.newCount": "Agen: {count} baru",
} satisfies AgentChatMessages;
