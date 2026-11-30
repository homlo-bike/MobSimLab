import type { MslabMessages } from "./en";

/** .mslab project file messages (ja). */
export const mslabJa = {
  "menu.saveMslab": ".mslab ファイルとして保存",
  "home.openMslab": ".mslab ファイルを開く",
  "home.openingMslab": "ファイルを開いています…",
  "home.openedMslab": "「{name}」を新しいプロジェクトとして開きました。",
  "home.leftOut": "取り込まれなかったもの：{list}",
  "mslab.body":
    "プロジェクトの図面、設定、シナリオ、プラグインを 1 つのファイルに保存します。どの MobSimLab でも開き直せます。",
  "mslab.runs": "保存済みのシミュレーション実行も含める（ファイルが大きくなります）",
  "mslab.map":
    "静的ビューア用の地図データを含める：プロジェクト区域の道路、建物、人口、国の数値（ファイルが大きくなり、数分かかることがあります）",
  "static.empty":
    "このサイトにはまだプロジェクトがありません。.mslab ファイルを projects フォルダーに置き、tools/add-projects.mjs を実行してください。",
  "mslab.save": "ファイルを保存",
  "savedFiles.title": "保存するプロジェクトファイル",
  "savedFiles.intro":
    "保存する .mslab ファイルに含める内容を選びます。ファイルから開いたプロジェクトはこのデータをすぐに使います。サイズはファイル圧縮前のものです。",
  "savedFiles.refresh": "更新",
  "savedFiles.loadFailed": "サイズを読み込めませんでした。",
  "savedFiles.whenSaving": "ファイル保存時に作成",
  "savedFiles.none": "まだありません",
  "savedFiles.from": "取得元：{source}",
  "savedFiles.at": "最終更新 {date}",
  "savedFiles.update": "更新",
  "savedFiles.updateOf": "{name}を更新",
  "savedFiles.always": "常に保存",
  "savedFiles.later": "まだファイルに保存されません：今後の更新で対応予定",
  "savedFiles.include": "{name}を保存ファイルに含める",
  "savedFiles.total": "現在ファイルに保存：圧縮前 {size}",
  "savedFiles.design": "図面と設定",
  "savedFiles.vehicles": "独自の車両と車両編成",
  "savedFiles.processed": "計算済みの結果（時刻表、表、GIS、路線図）",
  "savedFiles.runs": "シミュレーションと需要の実行（OD 行列を含む）",
  "savedFiles.comments": "コメントとスレッド",
  "savedFiles.history": "変更履歴",
  "savedFiles.osm": "プロジェクト区域の OpenStreetMap データ",
  "savedFiles.liveTiles": "ツールがその場で取得した地図タイル",
  "savedFiles.elevation": "標高",
  "savedFiles.population": "人口",
  "savedFiles.uploads": "アップロードした地図・標高・人口ファイル",
  "savedFiles.facts": "場所の情報（国、祝日、気候）",
  "savedFiles.economy": "経済データ（世界銀行）",
  "savedFiles.otherFetched": "その他の取得データ（シェアサイクル、水深、場所）",
  "savedFiles.viewerMap": "静的ビューア用の地図データ",
  "mslab.results": "ツールが計算した結果を含める（再計算せずにプロジェクトが開きます）",
  "mslab.vehicles": "プロジェクト独自の車両と車両編成を含める",
  "mslab.fromPrefs": "これらの選択はプロジェクト設定 → 保存するプロジェクトファイルから始まります。",
  "mslab.comments": "コメントとスレッドを含める",
  "mslab.history": "変更された値の履歴を含める",
  "mslab.fetched":
    "ダウンロード済みデータ（地図タイル、標高、人口、気候と経済の数値）を、プロジェクト設定で選んだとおりに含める",
  "mslab.fromFile": "プロジェクトファイルから",
  "missingData.title": "ファイルに含まれていなかったデータ",
  "missingData.body":
    "「{name}」は以下のデータなしで開かれました。指示するまで何もダウンロードされません。「ダウンロード」を押すと、ダウンロードを開始する場所でプロジェクトが開きます。",
  "missingData.download": "ダウンロード",
  "missingData.downloadOf": "{name}をダウンロード",
  "missingData.later": "今はしない",
  "missingData.tooLarge":
    "このファイルは、この MobSimLab が開ける {max} より大きいため、次を除いて開きました: {list}。",
} satisfies MslabMessages;
