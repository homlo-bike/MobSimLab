import type { SaveStatusMessages } from "./en";

/** Save symbol messages (ja). */
export const saveStatusJa = {
  "save.savedAt": "{time} に保存済み",
  "save.notSaved": "未保存",
  "save.notSavedYet": "まだ保存されていません",
  "save.noConnection": "接続なし",
  "save.noServer": "サーバーに接続できません。",
  "save.deviceOfflineShort": "デバイスはオフライン",
  "save.deviceOffline": "このデバイスはオフラインです。",
  "save.reconnecting": "再接続中…",
  "save.connected": "接続済み",
  "save.conflictShort": "保存の競合",
  "save.kept.one": "{count} 件の図面は保存されるまでこのデバイスに保持されます。",
  "save.kept.other": "{count} 件の図面は保存されるまでこのデバイスに保持されます。",
  "save.notKept.one":
    "{count} 件の図面をこのデバイスに保持できません。保存されるまでこのページを開いたままにしてください。",
  "save.notKept.other":
    "{count} 件の図面をこのデバイスに保持できません。保存されるまでこのページを開いたままにしてください。",
  "save.discarded": "破棄した変更（相手のものを使う）",
  "save.bringBack": "元に戻す: {drawing}（{time}）",
  "save.details": "保存と接続",
  "save.connection": "接続",
  "save.changes": "変更",
} satisfies SaveStatusMessages;
