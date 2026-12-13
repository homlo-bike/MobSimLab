import type { scenariosUiEn } from "./en";

/** tr messages of project scenarios; see ./en.ts. */
export const scenariosUiTr: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Varsayılan",
  "scn2.title": "Senaryolar",
  "scn2.intro":
    "Her senaryo projenin bir aşamasıdır. Her nesne, ayarlarında işaretlenen bir veya daha fazla senaryoya aittir; böylece hiçbir şey iki kez çizilmez. Harita, araçlar ve tablolar Harita katmanları altında seçilen senaryoyu gösterir ve yeni nesneler ona eklenir.",
  "scn2.nameOf": "{name} adı",
  "scn2.up": "{name} yukarı taşı",
  "scn2.down": "{name} aşağı taşı",
  "scn2.archive": "Arşivle",
  "scn2.unarchive": "Geri yükle",
  "scn2.archived": "arşivlendi",
  "scn2.deleteConfirm": "{name} silinsin mi? Yalnızca ona ait nesneler de silinir.",
  "scn2.deleteYes": "Sil",
  "scn2.lastOne": "Bir projede en az bir senaryo kalır.",
  "scn2.new": "Yeni senaryo",
  "scn2.copyFrom": "Şunun nesneleriyle başla",
  "scn2.copyNone": "Nesne yok",
  "scn2.add": "Senaryo ekle",
  "scn2.field": "Senaryolar",
  "scn2.mapLabel": "Senaryo",
  "scn2.compareIntro":
    "Her senaryonun kendisine ait nesnelerden hesaplanan değerleri. Senaryoları Proje tercihleri → Senaryolar bölümünde oluşturup yönetin.",
  "scn2.shownTag": "haritada",
  "scn2.vsShown": "{name} karşısında {change}",
};
