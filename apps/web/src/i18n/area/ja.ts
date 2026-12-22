import type { AreaMessages } from "./en";

/** Project area messages (ja). */
export const areaJa = {
  "aw.title": "プロジェクト範囲",
  "aw.editing": "{name} の範囲を編集中",
  "aw.search": "ホムスなどの場所を検索して移動し、その OSM 地域を一覧表示します",
  "aw.tools": "描画ツール",
  "aw.draw": "ポリゴンを描く",
  "aw.osm": "OSM地域",
  "aw.hint.draw":
    "タップで頂点を追加します。最初の頂点をタップするか Enter キーでポリゴンを閉じます。「最後の頂点を削除」または Backspace キーで最後の頂点を取り消します。",
  "aw.hint.edit":
    "ポリゴンをタップして選択します。頂点をドラッグして移動、中点をドラッグして頂点を追加、頂点をタップして「頂点を削除」で削除します。",
  "aw.removeCorner": "頂点を削除",
  "aw.removeLast": "最後の頂点を削除",
  "aw.statArea": "面積",
  "aw.statDownload": "推定ダウンロード量",
  "aw.mb": "{mb} MB",
  "aw.limit": "上限 {mb} MB",
  "aw.overLimit":
    "この範囲の地図データは、1 プロジェクトの上限 {mb} MB を超えています。範囲を小さくするか、路線沿いのポリゴンを「幹線道路と鉄道のみ」にしてください。",
  "aw.polygons": "ポリゴン",
  "aw.empty":
    "ポリゴンはまだありません。プロジェクトが対象とする各地点を囲むポリゴンと、各都市間路線に沿った細長いポリゴンを描いてください。",
  "aw.detail.full": "すべて",
  "aw.detail.main": "幹線道路と鉄道のみ",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "名前",
  "aw.detail": "詳細度",
  "aw.fullHelp": "街路、小道、建物、学校と病院、100 m 単位の人口、地形。",
  "aw.mainHelp":
    "高速道路、主要幹線道路、鉄道、地形、1 km 単位の人口。建物は含みません。騒音マップと徒歩アクセスのため、沿線の町は「すべて」で描いてください。",
  "aw.delete": "ポリゴンを削除",
  "aw.newName": "範囲 {n}",
  "aw.save": "範囲を保存",
  "aw.confirm.title": "新しい部分の地図データをダウンロードしますか？",
  "aw.confirm.body":
    "新規または変更: {list}。約 {mb} MB 必要です。削除した部分は使われなくなります。確定するまで何もダウンロードしません。",
  "aw.confirm.item": "{name}（{detail}、{area} km²）",
  "aw.confirm.back": "地図に戻る",
  "aw.confirm.save": "保存して {mb} MB をダウンロード",
  "aw.confirm.toGeofabrik":
    "ポリゴンが {max} km² を超えたため、地図データは Overpass ではなく Geofabrik から取得します。ポリゴンが及ぶ各国をダウンロードし、ポリゴンに合わせて切り出します。",
  "aw.select": "範囲を選択",
  "aw.selectHint": "地図上にプロジェクトの境界を描きます。地図データはその内側だけダウンロードします。",
  "aw.change": "範囲を変更",
  "aw.download": "地図データ約 {mb} MB",
  "aw.downloadNow": "地図データを今すぐダウンロード",
  "aw.downloadNowHelp": "ツールは道路、鉄道、建物をプロジェクト自身のコピーから読み込みます。",
  "aw.liveOnlyHelp":
    "代わりにツールは OpenStreetMap をライブで読み込みます。遅く、サービスが混雑していると失敗することがあります。あとで「地図データ」からダウンロードできます。",
  "aw.liveOnly": "地図データをライブで読み込み",
  "aw.outline": "プロジェクト範囲の輪郭",
  "aw.prefsIntro":
    "プロジェクトの周りに描いたポリゴンです。地図データはその内側だけ、各ポリゴンの詳細度でダウンロードします。",
  "aw.dataFrom": "{date} の地図データ",
  "aw.noData": "地図データは未ダウンロード",
  "aw.editArea": "範囲を編集",
  "aw.drawArea": "範囲を描く",
  "aw.refresh": "地図データを更新",
  "aw.refreshHelp":
    "更新すると、同じ範囲の最新の OpenStreetMap データをダウンロードします。それまで計画はデータの日付を保ちます。",
  "aw.none": "プロジェクト範囲はまだありません。ツールが地図データを使えるよう、範囲を描いてください。",
  "aw.saved": "範囲を保存しました。",
  "aw.data.noArea":
    "まずプロジェクト設定でプロジェクト範囲を描いてください。インポートはその範囲を対象にします。",
  "aw.data.area": "プロジェクト範囲：{names}。インポートはこれらのポリゴンのみを対象とします（{area} km²）。",
  "aw.pop.none": "プロジェクト範囲はまだありません。プロジェクト設定で描いてください。",
  "aw.pop.box": "プロジェクト範囲のポリゴン：{km2} km²。インポートはこれらのみを対象とします。",
  "aw.tiles.other": "地図タイル {count} 枚",
  "aw.count.other": "ポリゴン {count} 個",
  "aw.out.title": "プロジェクト範囲外の地図データをダウンロードしますか？",
  "aw.out.note":
    "地域 {name} はプロジェクト範囲の外まで広がっています。外側の部分には新しい地図データが必要です。",
  "aw.out.part": "外側の部分",
  "aw.out.km2": "約 {km2} km²",
  "aw.out.detail": "外側の部分の詳細度",
  "aw.out.overLimit":
    "これを加えると、プロジェクト範囲の地図データが 1 プロジェクトの上限 {mb} MB を超えます。「幹線道路と鉄道のみ」を選ぶか、プロジェクト設定で範囲を小さくしてください。",
  "aw.out.adds":
    "ダウンロードすると、この地域が新しいポリゴンとしてプロジェクト範囲に追加されます。後で範囲ウィンドウで編集できます。",
  "aw.out.keep": "地域を残し、ダウンロードしない",
  "aw.out.download": "{mb} MB をダウンロード",
  "aw.out.downloading": "ダウンロード中…",
  "aw.data.regions": "Geofabrik の地域",
  "aw.data.regionsHelp": "ポリゴンがかかる国ごとに 1 回ダウンロードし、それぞれポリゴンで切り出します。",
  "aw.outside.streetLine": "路線 {name} がプロジェクト範囲の外、地図データのない場所に出ています。",
  "aw.outside.pluginLine": "路線 {name} がプロジェクト範囲の外、地図データのない場所に出ています。",
  "aw.outside.railway": "鉄道がプロジェクト範囲の外、地図データのない場所に出ています。",
  "aw.outside.depot": "車庫 {name} がプロジェクト範囲の外、地図データのない場所に出ています。",
  "aw.outside.cargoBike": "カーゴバイクのルートがプロジェクト範囲の外、地図データのない場所に出ています。",
  "aw.outside.fix": "プロジェクト設定の「プロジェクト範囲」で範囲を広げてください。",
} satisfies AreaMessages;
