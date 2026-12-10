import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (tr). */
export const agentExtrasTr = {
  "agentx.settings": "Ayarlar",
  "agentx.projects": "Projeler",
  "agentx.accessHelp":
    "Bu ajanın projelerinizde yapabilecekleri. Hiçbir zaman sizin rolünüzden fazlasını almaz. Yalnızca okuma: okur, ama hiçbir şeyi değiştirmez ve çalıştırma başlatmaz. Gizli: projeyi görmez. Ajanın kendi oluşturduğu projeler ona açık kalır.",
  "agentx.default": "Diğer projeler",
  "agentx.access.write": "Kullanma ve değiştirme",
  "agentx.access.read": "Yalnızca okuma",
  "agentx.access.none": "Gizli",
  "agentx.addProject": "Bir proje seçin",
  "agentx.add": "Ekle",
  "agentx.remove": "Kaldır",
  "agentx.limits": "Günlük sınırlar",
  "agentx.runsPerDay": "Günde çalıştırma",
  "agentx.computePerDay": "Günde işçi dakikası",
  "agentx.noLimit": "Sınır yok",
  "agentx.used": "Son 24 saatte: {runs} çalıştırma, {minutes} işçi dakikası.",
  "agentx.save": "Kaydet",
  "agentx.saved": "Kaydedildi.",
  "agentx.access.propose": "Değişiklik öner",
  "agentx.proposeHelp":
    "Değişiklik öner: ajanın projenin kayıtlı bölümlerinde yaptığı değişiklikler, kabul edip reddedeceğiniz bir öneri olarak bekler. Diğer değişiklikler reddedilir.",
  "agentx.changes": "Değişiklikler",
  "agentx.noChanges": "Bu ajan son 30 günde hiçbir şey değiştirmedi.",
  "agentx.session": "{project}, {from} – {to}",
  "agentx.sessionParts": "Değişen: {parts}",
  "agentx.undo": "Geri al",
  "agentx.undone": "Geri alındı",
  "agentx.undoConflict":
    "Biri ajandan sonra {parts} kaydetti. Yine de geri al, bu sonraki değişikliklerin de yerine geçer.",
  "agentx.undoAnyway": "Yine de geri al",
  "agentx.undoDone": "Geri alındı: {parts}.",
  "agentx.proposals": "Ajanlardan öneriler",
  "agentx.proposal": "{client}, {project} için değişiklik öneriyor",
  "agentx.more": "Gösterilmeyen diğer değişiklikler: {count}",
  "agentx.partConflict": "Ajan buradan başladığından beri biri bunu kaydetti.",
  "agentx.accept": "Kabul et",
  "agentx.reject": "Reddet",
  "agentx.acceptConflict":
    "Ajan başladığından beri biri {parts} kaydetti. Yine de kabul et, bu değişikliklerin yerine geçer.",
  "agentx.acceptAnyway": "Yine de kabul et",
  "agentx.acceptDone": "Kaydedildi: {parts}.",
  "agentx.rejected": "Reddedildi. Hiçbir şey kaydedilmedi.",
  "agentx.op.added": "eklendi",
  "agentx.op.removed": "kaldırıldı",
  "agentx.teams": "Ajan sohbetindeki ekipler",
  "agentx.teamsHelp":
    "Bu ajanın ekip adları, virgülle ayrılmış, örneğin tram veya depots. Ajan sohbetinde @tram yazmak o ekipteki her ajandan bahseder.",
} satisfies AgentExtrasMessages;
