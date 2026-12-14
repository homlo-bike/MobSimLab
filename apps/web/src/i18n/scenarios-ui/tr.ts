import type { scenariosUiEn } from "./en";

/** tr messages of project scenarios; see ./en.ts. */
export const scenariosUiTr: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Varsayılan",
  "scn2.title": "Senaryolar",
  "scn2.intro":
    "Her nesne bir veya daha fazla senaryoya aittir. Harita, Harita katmanlarında seçilen senaryoyu gösterir.",
  "scn2.nameOf": "{name} adı",
  "scn2.up": "Yukarı",
  "scn2.down": "Aşağı",
  "scn2.archive": "Arşivle",
  "scn2.unarchive": "Geri yükle",
  "scn2.archived": "Arşivlendi",
  "scn2.deleteConfirm": "{name} silinsin mi? Yalnızca bu senaryodaki nesneler de silinir.",
  "scn2.deleteYes": "Sil",
  "scn2.lastOne": "Son senaryo",
  "scn2.new": "Yeni senaryo",
  "scn2.copyFrom": "Nesneleri şuradan kopyala",
  "scn2.copyNone": "Hiçbiri",
  "scn2.add": "Senaryo ekle",
  "scn2.field": "Senaryolar",
  "scn2.mapLabel": "Senaryo",
  "scn2.compareIntro": "Her senaryonun rakamları. Senaryoları proje tercihlerinde yönetin.",
  "scn2.shownTag": "Haritada",
  "scn2.vsShown": "{name} ile kıyasla: {change}",
};
