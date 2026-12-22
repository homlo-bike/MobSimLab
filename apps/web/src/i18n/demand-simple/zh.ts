import type { demandSimpleEn } from "./en";

/** zh messages of the simplified demand model; see ./en.ts. */
export const demandSimpleZh: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "概览",
  "dem2.riders": "乘客",
  "dem2.people": "人口",
  "dem2.jobs": "岗位",
  "dem2.trips": "工作日出行",
  "dem2.quick": "快速估算",
  "dem2.fromRegions": "{count} 个分区使用了你的区域数据。",
  "dzone2.none": "尚无分区：请发布一条线路。",
  "dem2.quickRun": "快速运行",
  "dem2.quickDone": "{when} 的快速运行。",
  "dem2.quickNote":
    "在 {zones} 个较大分区上的快速运行，不含评估效益：乘客量的粗略参考。项目的客流请使用完整运行。",
  "dem2.quickTag": "，快速运行",
};
