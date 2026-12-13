import type { prefsPagesEn } from "./en";

/** zh messages of Project preferences pages; see ./en.ts. */
export const prefsPagesZh: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "导入和导出",
  "prefs.spareTitle": "备用车辆",
  "prefs.spareIntro":
    "除高峰运营车辆外另行保留的备用车辆，按其所占比例，分运输方式设置。表格 → 时刻表中的车队会计入这些车辆。",
  "tt.tbl.blocksText":
    "每个车辆交路是一辆车（铁路为一列车）的一天：从车场出车，在每个终点站停留后依次运行各趟车次，然后回车场。车队为每个交路一辆车，加上项目偏好中设置的备用车辆。",
  "ben.variablesShow": "显示变量",
  "ben.variablesTitle": "公式的变量",
};
