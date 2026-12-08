import type { otherProjectsEn } from "./en";

/** 中文: messages of the other projects shown as read-only map layers. */
export const otherProjectsZh: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "其他项目",
  "otherProjects.unnamed": "其他项目",
  "otherProjects.add": "显示另一个项目…",
  "otherProjects.pick": "要显示的项目",
  "otherProjects.choose": "选择项目",
  "otherProjects.none": "没有您可以打开的其他项目",
  "otherProjects.loading": "正在加载您的项目…",
  "otherProjects.pickHint":
    "它的线网会作为只读图层显示给本项目的所有成员。这是一个快照：那边的更改在有人刷新后才会显示在这里。",
  "otherProjects.addThis": "显示",
  "otherProjects.adding": "正在生成快照…",
  "otherProjects.close": "关闭",
  "otherProjects.full": "最多可显示 {n} 个其他项目。",
  "otherProjects.snapshot": "{date} 的快照：",
  "otherProjects.counts": "{lines} 条线路，{stops} 个站点，{stations} 个车站，{depots} 个车场。",
  "otherProjects.readOnly":
    "只读。点击线路、站点、车站、车场或轨道可查看它是什么。新站点和车站会吸附到它的站点和车站上。",
  "otherProjects.show": "显示",
  "otherProjects.element.lines": "线路",
  "otherProjects.element.stops": "站点和车站",
  "otherProjects.element.depots": "车场",
  "otherProjects.element.tracks": "铁路轨道",
  "otherProjects.refresh": "刷新快照",
  "otherProjects.refreshing": "正在刷新…",
  "otherProjects.remove": "移除",
  "otherProjects.failed": "无法生成 {name} 的快照：{error}",
  "otherProjects.tooLarge": "快照太大，无法随本项目保存。请先移除另一个项目。",
  "otherProjects.kind.line": "线路",
  "otherProjects.kind.stop": "站点",
  "otherProjects.kind.station": "车站",
  "otherProjects.kind.depot": "车场",
  "otherProjects.kind.track": "轨道",
  "otherProjects.click.lines": "线路：{lines}",
  "otherProjects.click.note": "其他项目，只读（{date} 的快照）",
};
