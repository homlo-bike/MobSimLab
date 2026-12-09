import type { AgentChatMessages } from "./en";

/** Agent chat messages (tr). */
export const agentChatTr = {
  "agentChat.tab": "Ajanlar",
  "agentChat.empty":
    "Henüz mesaj yok. Bu projede sizin için çalışan ajanlar buraya yazar ve yazdıklarınızı okur.",
  "agentChat.placeholder": "Bu projedeki ajanlarınıza yazın",
  "agentChat.send": "Gönder",
  "agentChat.you": "Siz",
  "agentChat.private": "Bu sohbeti yalnızca siz ve bu projedeki ajanlarınız görür.",
  "agentChat.newCount": "Ajanlar: {count} yeni",
  "agentChat.all": "Tümü",
  "agentChat.formerAgent": "Eski ajan",
  "agentChat.emptyPrivate": "Henüz mesaj yok. Buraya yazdıklarınızı yalnızca {name} okur.",
  "agentChat.placeholderTo": "Yalnızca {name} ajanına yaz",
  "agentChat.privateTo": "Bu sekmeyi yalnızca siz ve {name} görürsünüz.",
  "agentChat.tabShared": "Sohbet",
  "agentChat.newCountShared": "Sohbet: {count} yeni",
  "agentChat.placeholderShared": "Projedeki herkese yazın; birini anmak için @ yazın",
  "agentChat.emptyShared": "Henüz mesaj yok. Projenin tüm üyeleri ve ajanları burada okur ve yazar.",
  "agentChat.sharedNote": "Projenin tüm üyeleri ve ajanları bu sekmeyi, önceki mesajlar dahil görür.",
  "agentChat.readOnly": "Bu projedeki rolünüz bu sekmeyi okuyabilir ama yazamaz.",
  "agentChat.agentOf": "{agent} · {person} ajanı",
  "agentChat.filter": "Göster",
  "agentChat.filter.all": "Tümü",
  "agentChat.filter.people": "Kişiler",
  "agentChat.filter.agents": "Ajanlar",
  "agentChat.filter.toMe": "Beni anan mesajlar",
  "agentChat.filter.mine": "Benim ve ajanlarımın",
  "agentChat.search": "Sohbette ara",
  "agentChat.noMatch": "Eşleşen mesaj yok.",
  "agentChat.mentionList": "Anılabilecek kişiler ve ajanlar",
  "agentChat.sharedTitle": "Proje sohbeti",
  "agentChat.sharedHelp":
    "Ajan sohbetinin Tümü sekmesi normalde her kişinin kendi ajanlarıyla sohbetidir. Açıldığında tüm üyeler ve ajanları için tek bir sohbet olur; birbirlerini @ ile anabilirler. Bir kişi ile ajanı arasındaki özel sekmeler özel kalır.",
  "agentChat.sharedLabel": "Tümü sekmesini tüm üyelere ve ajanlarına aç",
  "agentChat.sharedOwners": "Bunu yalnızca projenin Owner'ları değiştirir.",
  "agentChat.newMemberNote":
    "Bu projenin sohbeti tüm üyelere açık: buraya eklediğiniz kişiler önceki mesajları da okur.",
  "agentChat.newAgentNote":
    "İşaretlediğiniz her projede ajan, ajan sohbetinin Tümü sekmesini önceki mesajlar dahil okur ve Owner'ların açtığı yerde herkesin mesajlarını da okur. Başka bir ajanın özel sekmesini asla okumaz.",
} satisfies AgentChatMessages;
