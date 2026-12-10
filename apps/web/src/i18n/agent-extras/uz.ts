import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (uz). */
export const agentExtrasUz = {
  "agentx.settings": "Sozlamalar",
  "agentx.projects": "Loyihalar",
  "agentx.accessHelp":
    "Bu agent loyihalaringizda nima qila oladi. U hech qachon o'zingizning rolingizdan ko'proq huquq olmaydi. Faqat o'qish: o'qiydi, lekin hech narsani o'zgartirmaydi va hisob-kitob boshlamaydi. Yashirin: loyihani ko'rmaydi. Agent o'zi yaratgan loyihalar unga ochiq qoladi.",
  "agentx.default": "Boshqa loyihalar",
  "agentx.access.write": "Foydalanish va o'zgartirish",
  "agentx.access.read": "Faqat o'qish",
  "agentx.access.none": "Yashirin",
  "agentx.addProject": "Loyihani tanlang",
  "agentx.add": "Qo'shish",
  "agentx.remove": "Olib tashlash",
  "agentx.limits": "Kunlik cheklovlar",
  "agentx.runsPerDay": "Kuniga hisob-kitoblar",
  "agentx.computePerDay": "Kuniga ishlovchi daqiqalari",
  "agentx.noLimit": "Cheklovsiz",
  "agentx.used": "Oxirgi 24 soatda: {runs} hisob-kitob, {minutes} ishlovchi daqiqasi.",
  "agentx.save": "Saqlash",
  "agentx.saved": "Saqlandi.",
  "agentx.access.propose": "O'zgarishlarni taklif qilish",
  "agentx.proposeHelp":
    "O'zgarishlarni taklif qilish: agentning loyihaning saqlangan qismlaridagi o'zgarishlari siz qabul qiladigan yoki rad etadigan taklif sifatida kutadi. Boshqa o'zgarishlar rad etiladi.",
  "agentx.changes": "O'zgarishlar",
  "agentx.noChanges": "Bu agent so'nggi 30 kunda hech narsani o'zgartirmadi.",
  "agentx.session": "{project}, {from} dan {to} gacha",
  "agentx.sessionParts": "O'zgartirildi: {parts}",
  "agentx.undo": "Bekor qilish",
  "agentx.undone": "Bekor qilindi",
  "agentx.undoConflict":
    "Agentdan keyin kimdir {parts} ni saqladi. «Baribir bekor qilish» o'sha keyingi o'zgarishlarni ham almashtiradi.",
  "agentx.undoAnyway": "Baribir bekor qilish",
  "agentx.undoDone": "Bekor qilindi: {parts}.",
  "agentx.proposals": "Agentlardan takliflar",
  "agentx.proposal": "{client} {project} ga o'zgarishlar taklif qilmoqda",
  "agentx.more": "Ko'rsatilmagan yana o'zgarishlar: {count}",
  "agentx.partConflict": "Agent shundan boshlaganidan beri kimdir buni saqladi.",
  "agentx.accept": "Qabul qilish",
  "agentx.reject": "Rad etish",
  "agentx.acceptConflict":
    "Agent boshlaganidan beri kimdir {parts} ni saqladi. «Baribir qabul qilish» o'sha o'zgarishlarni almashtiradi.",
  "agentx.acceptAnyway": "Baribir qabul qilish",
  "agentx.acceptDone": "Saqlandi: {parts}.",
  "agentx.rejected": "Rad etildi. Hech narsa saqlanmadi.",
  "agentx.op.added": "qo'shildi",
  "agentx.op.removed": "olib tashlandi",
  "agentx.teams": "Agentlar chatidagi jamoalar",
  "agentx.teamsHelp":
    "Bu agentning jamoa nomlari, vergul bilan ajratilgan, masalan tram yoki depots. Agentlar chatida @tram deb yozish o'sha jamoadagi har bir agentni eslatadi.",
} satisfies AgentExtrasMessages;
