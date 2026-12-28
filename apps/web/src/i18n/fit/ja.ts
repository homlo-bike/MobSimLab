import type { FitMessages } from "./en";

/** Fit report messages (ja). */
export const fitJa = {
  "tnav.demand.fit": "モデル適合度",
  "fit.title": "モデル適合度",
  "fit.intro":
    "完全なシミュレーションの平日乗車数を観測値と比べます。GEH が 5 未満なら良い一致です。GEH は時間交通量向けのため、平日の値を {hours} 時間に割り振ります。",
  "fit.noRun": "比較するには、Sim Lab で利用者数を有効にした完全なシミュレーションを実行してください。",
  "fit.nothing":
    "観測データがまだありません。観測カウントをアップロードするか、下で停留所ごとの乗車数を入力してください。",
  "fit.counts": "観測カウント",
  "fit.stations": "入力した乗車数",
  "fit.col.set": "観測",
  "fit.col.compared": "比較数",
  "fit.col.geh": "GEH 5 未満",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} / {total}",
  "fit.col.item": "路線または停留所",
  "fit.col.observed": "観測値",
  "fit.col.modelled": "モデル値",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "路線",
  "fit.kind.stop": "停留所",
  "fit.notInRun": "実行に含まれない",
  "fit.rows": "各カウント（{n}）",
  "fit.rowsTyped": "各停留所（{n}）",
  "fit.shares": "交通手段分担",
  "fit.col.mode": "手段",
  "fit.mode.transit": "公共交通",
  "fit.mode.car": "自動車",
  "fit.mode.walk": "徒歩",
  "fit.mode.cycle": "自転車",
  "fit.carKm": "自動車の平均トリップ",
  "fit.upload": "カウントをアップロード",
  "fit.uploadHelp":
    "列は kind（line または stop）、id（ID または名前）、平日乗車数です。以前に保存したカウントを置き換え、Sim Lab の実行はこれに合わせて校正されます。",
  "fit.remove": "カウントを削除",
} satisfies FitMessages;
