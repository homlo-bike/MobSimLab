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
  "agentChat.all": "Semua",
  "agentChat.formerAgent": "Agen sebelumnya",
  "agentChat.emptyPrivate": "Belum ada pesan. Hanya {name} yang membaca tulisan Anda di sini.",
  "agentChat.placeholderTo": "Tulis hanya ke {name}",
  "agentChat.privateTo": "Hanya Anda dan {name} yang melihat tab ini.",
  "agentChat.tabShared": "Obrolan",
  "agentChat.newCountShared": "Obrolan: {count} baru",
  "agentChat.placeholderShared": "Tulis ke semua orang di proyek; ketik @ untuk menyebut",
  "agentChat.emptyShared":
    "Belum ada pesan. Semua anggota proyek dan agen mereka membaca dan menulis di sini.",
  "agentChat.sharedNote": "Semua anggota proyek dan agen mereka melihat tab ini, termasuk pesan sebelumnya.",
  "agentChat.readOnly": "Peran Anda di proyek ini dapat membaca tab ini tetapi tidak menulis.",
  "agentChat.agentOf": "{agent} · agen milik {person}",
  "agentChat.filter": "Tampilkan",
  "agentChat.filter.all": "Semua",
  "agentChat.filter.people": "Orang",
  "agentChat.filter.agents": "Agen",
  "agentChat.filter.toMe": "Yang menyebut saya",
  "agentChat.filter.mine": "Milik saya dan agen saya",
  "agentChat.search": "Cari di obrolan",
  "agentChat.noMatch": "Tidak ada pesan yang cocok.",
  "agentChat.mentionList": "Orang dan agen untuk disebut",
  "agentChat.sharedTitle": "Obrolan proyek",
  "agentChat.sharedHelp":
    "Tab Semua di obrolan agen biasanya obrolan tiap orang dengan agennya. Buka agar menjadi satu obrolan untuk semua anggota dan agen mereka, yang dapat saling menyebut dengan @. Tab pribadi antara seseorang dan agennya tetap pribadi.",
  "agentChat.sharedLabel": "Buka tab Semua untuk semua anggota dan agen mereka",
  "agentChat.sharedOwners": "Hanya Owner proyek yang mengubah ini.",
  "agentChat.newMemberNote":
    "Obrolan proyek ini terbuka untuk semua anggota: orang yang Anda tambahkan di sini juga membaca pesan sebelumnya.",
  "agentChat.newAgentNote":
    "Di setiap proyek yang Anda centang, agen membaca tab Semua obrolan agen, termasuk pesan sebelumnya, dan di proyek yang dibuka Owner, pesan semua orang. Agen tidak pernah membaca tab pribadi agen lain.",
  "agentChat.loadOlder": "Muat pesan lebih lama",
  "agentChat.deleted": "Pesan dihapus",
  "agentChat.editLabel": "Sunting pesan",
  "agentChat.saveEdit": "Simpan",
  "agentChat.cancelEdit": "Batal",
  "agentChat.edited": "(disunting)",
  "agentChat.edit": "Sunting",
  "agentChat.deleteConfirm": "Hapus pesan ini? Teksnya dihapus untuk semua orang.",
  "agentChat.delete": "Hapus",
  "agentChat.mentionCount": "{count} menyebut Anda",
} satisfies AgentChatMessages;
