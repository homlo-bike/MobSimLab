import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (zh). */
export const dataLimitsZh = {
  "dl.tab": "数据限制",
  "dl.intro":
    "项目区域、其地图数据和上传文件的最大大小；更改立即生效，无需重启。保护服务器本身的限制（如内存和超时）仍在服务器设置中。",
  "dl.osmMaxAreaKm2": "OSM 导入区域",
  "dl.osmPbfMaxMb": "OSM 文件大小",
  "dl.areaMaxMb": "项目区域数据",
  "dl.demMaxAreaKm2": "高程导入区域",
  "dl.demUploadMaxMb": "高程文件大小",
  "dl.populationMaxAreaKm2": "人口导入区域",
  "dl.populationUploadMb": "人口文件大小",
  "dl.mslabMaxMb": "项目文件大小",
  "dl.unitKm2": "平方公里",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "生效值：{value} {unit}，在此设置。",
  "dl.inForceDefault": "生效值：{value} {unit}，服务器默认值。",
  "dl.serverDefault": "服务器默认值：{value}（{env}）。",
  "dl.range": "允许范围：{min} 至 {max}。",
  "dl.emptyHint": "留空即使用服务器默认值。整个国家的完整细节需要数十 GB：请将走廊绘制为“仅主要道路和铁路”。",
} satisfies DataLimitsMessages;
