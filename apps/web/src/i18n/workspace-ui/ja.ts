import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ja). */
export const workspaceUiJa = {
  "checks.menu": "チェック",
  "checks.menuCount": "チェック：エラー {errors} 件、警告 {warnings} 件",
  "checks.title": "すべてのモードのチェック",
  "checks.none":
    "まだチェックする項目はありません。路線、鉄道、車庫を描くと、そのチェックがここに表示されます。",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "最後に開いたときの状態",
  "checks.ruleDetail": "ルール: {rule} · {cite}",
  "checkRule.stop_spacing": "停留所間隔",
  "checkRule.stop_near_junction": "交差点直前の停留所",
  "checks.customGroup": "独自のルール",
  "checks.customMin": "{rule}：{what} は {value} で、最小値 {limit} を下回っています。",
  "checks.customMax": "{rule}：{what} は {value} で、最大値 {limit} を超えています。",
  "checkRule.brt_corridor": "BRT 回廊の配置",
  "checks.brtSide":
    "{line}：専用レーンが縁石沿いにあり、右左折車、駐車車両、荷さばきが妨げになります。BRT Standard は道路中央の専用レーンを最も高く評価します。",
  "checks.brtNoPassing":
    "{line}：駅に追い越し車線がないため、ホームに停まるバスが後続を止め、急行便が追い越せません。BRT Standard は駅での追い越し車線を勧めています。",
  "checkRule.stop_length": "乗降場所に対する停留所の長さ",
  "checkRule.step_free_stops": "停留所での段差なし乗降",
  "checks.stopShort":
    "{line}：停留所 {stop} の長さは {length} ですが、{vehicle} の車両の乗降場所 {areas} か所には {need} 必要です。バスが停留所後方の車線で並びます。",
  "checks.stopStepUp":
    "{line}：停留所 {stop}：縁石の高さ {kerb}、車両の床 {floor}、上りの段差 {step} が {limit} を超えています。段差なしで乗降できるよう縁石を高くしてください。",
  "checks.stopStepDown":
    "{line}：停留所 {stop}：縁石の高さ {kerb} は車両の床 {floor} より {step} 高く、{limit} を超えています。縁石を下げないとドアがその上で開きません。",
  "checkRule.platform_width": "ホームの幅",
  "checkRule.platform_alignment": "曲線や勾配上のホーム",
  "checks.platformWidthSide":
    "{mode}：相対式ホームの幅 {width} は最小値 {min} より狭いです（{stations}）。待つ人がホーム端の危険区域に押し出されます。設計ルールで広げてください。",
  "checks.platformWidthIsland":
    "{mode}：島式ホームの幅 {width} は最小値 {min} より狭いです（{stations}）。待つ人が両端の危険区域に押し出されます。設計ルールで広げてください。",
  "checkRule.transfer_walk": "乗り換えの徒歩距離",
  "checks.transferWalk":
    "{a} と {b} は交差していますが、最も近い停留所 {from} と {to} は {distance} 離れており、{limit} を超えています。乗り換える人が長く歩きます。交差地点の近くに両路線の停留所を置いてください。",
  "checks.spacingShort":
    "{line}: 停留所 {from} と {to} の間隔は {distance} で、最短間隔 {limit} より短いです。",
  "checks.spacingLong":
    "{line}: 停留所 {from} と {to} の間隔は {distance} で、最長間隔 {limit} より長いです。",
  "checkRule.curve_radius": "曲線半径",
  "checkRule.gradient": "最急勾配",
  "checkRule.platform_length": "最長編成に必要なホーム長",
  "checkRule.track_clearance": "線路間隔",
  "checkRule.switch_placement": "分岐器は直線・平坦な線路に",
  "checkRule.signal_spacing": "信号間隔と制動距離",
  "checkRule.level_crossings": "踏切",
  "checkRule.terminus_turnback": "路線端での折り返し",
  "checkRule.stabling_length": "留置線の長さ",
  "checkRule.street_running": "道路交通の中を走る路面電車",
  "checkRule.cycling_and_rails": "自転車と路面電車の軌道",
  "checkRule.dedicated_lanes": "道路交通の中を走るバス",
  "checkRule.line_directness": "直行性のある経路",
  "checkRule.swept_path": "曲がり角と停留所での軌跡",
  "checks.streetLine": "道路路線 · {name}",
  "checks.railway": "鉄道",
  "checks.depot": "車庫 · {name}",
  "undo.undo": "元に戻す",
  "undo.redo": "やり直す",
  "tour.checks.title": "チェック",
  "tour.checks.body":
    "ベルはすべてのモードのチェックをエラーから順に一覧表示します：道路路線、鉄道、車庫、プラグインの路線。選ぶと場所を表示します。",
  "settings.serverTab": "サーバー",
  "settings.server.local":
    "MobSimLab はこのコンピューターで動作しています。代わりに、このアプリをバックグラウンドで動く MobSimLab サーバー（Docker サーバーなど）に接続できます。",
  "settings.server.address": "サーバーのアドレス",
  "settings.server.connect": "接続",
  "settings.server.note":
    "アプリはサーバーを確認し、切り替える前に確認を求めます。このコンピューターのプロジェクトはここに残ります。.mslab ファイルとして保存して移してください。アプリの設定（⌘, または Ctrl+,）で元に戻せます。",
} satisfies WorkspaceUiMessages;
