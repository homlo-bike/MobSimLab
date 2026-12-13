import type { scenariosUiEn } from "./en";

/** zh messages of project scenarios; see ./en.ts. */
export const scenariosUiZh: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "默认",
  "scn2.title": "情景",
  "scn2.intro":
    "每个情景是项目的一个阶段。每个对象属于一个或多个情景，在其设置中勾选，因此无需重复绘制。地图、工具和表格显示在地图图层中选择的情景，新对象也归入该情景。",
  "scn2.nameOf": "{name} 的名称",
  "scn2.up": "上移 {name}",
  "scn2.down": "下移 {name}",
  "scn2.archive": "归档",
  "scn2.unarchive": "恢复",
  "scn2.archived": "已归档",
  "scn2.deleteConfirm": "删除 {name}？只属于它的对象也会被删除。",
  "scn2.deleteYes": "删除",
  "scn2.lastOne": "项目至少保留一个情景。",
  "scn2.new": "新情景",
  "scn2.copyFrom": "从以下情景的对象开始",
  "scn2.copyNone": "不含对象",
  "scn2.add": "添加情景",
  "scn2.field": "情景",
  "scn2.mapLabel": "情景",
  "scn2.compareIntro": "各情景的指标，按属于该情景的对象计算。请在项目偏好 → 情景中创建和管理情景。",
  "scn2.shownTag": "地图上",
  "scn2.vsShown": "相对 {name} {change}",
};
