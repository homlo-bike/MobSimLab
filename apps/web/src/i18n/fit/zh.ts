import type { FitMessages } from "./en";

/** Fit report messages (zh). */
export const fitZh = {
  "tnav.demand.fit": "模型拟合",
  "fit.title": "模型拟合",
  "fit.intro":
    "将完整仿真的工作日上车人数与观测值比较。GEH 小于 5 即为良好匹配；由于 GEH 适用于小时流量，工作日数值按 {hours} 小时分摊。",
  "fit.noRun": "请在 Sim Lab 中运行开启客流的完整仿真以进行比较。",
  "fit.nothing": "尚无观测数据。请上传观测计数，或在下方填写各站上车人数。",
  "fit.counts": "观测计数",
  "fit.stations": "填写的上车人数",
  "fit.col.set": "观测",
  "fit.col.compared": "已比较",
  "fit.col.geh": "GEH 小于 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} / {total}",
  "fit.col.item": "线路或站点",
  "fit.col.observed": "观测值",
  "fit.col.modelled": "模型值",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "线路",
  "fit.kind.stop": "站点",
  "fit.notInRun": "不在本次运行中",
  "fit.rows": "每条计数（{n}）",
  "fit.rowsTyped": "每个站点（{n}）",
  "fit.shares": "方式分担",
  "fit.col.mode": "方式",
  "fit.mode.transit": "公共交通",
  "fit.mode.car": "小汽车",
  "fit.mode.walk": "步行",
  "fit.mode.cycle": "自行车",
  "fit.carKm": "平均汽车出行距离",
  "fit.upload": "上传计数 CSV",
  "fit.uploadHelp":
    "列为 kind（line 或 stop）、id（编号或名称）和工作日上车人数。它会替换之前保存的计数，Sim Lab 的运行将据此校准。",
  "fit.remove": "删除计数",
} satisfies FitMessages;
