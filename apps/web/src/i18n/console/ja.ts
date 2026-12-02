import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ja). */
export const consoleJa = {
  "console.tag.log": "ログ",
  "console.tag.serverLog": "サーバー",
  "console.tag.webLog": "Webアプリ",
  "console.resize": "ドラッグしてコンソールの高さを変更",
  "settings.consoleLogs": "コンソールにログを表示",
  "settings.consoleLogs.about": "問題を調べるための、サーバーとこのWebアプリのログ行",
  "settings.webLogLevel": "Webアプリのログレベル",
  "settings.serverLogLevel.adminOnly":
    "サーバーは自身のログレベル以上の行を書き込みます。変更できるのは管理者だけです。",
  "console.source.calculations": "計算",
  "console.run.capacity": "容量テスト",
  "console.run.sweep": "設定スイープ",
  "console.run.road": "道路シミュレーション",
  "console.run.calendar": "カレンダー実行",
  "console.run.demand": "需要モデル",
  "console.run.queued": "{job}はサーバーを待っています。",
  "console.run.running": "{job}をサーバーで開始しました。",
  "console.run.progress": "{job}: {percent}% 完了。",
  "console.run.ready": "{job}の準備ができました。",
  "console.run.cancelled": "{job}はキャンセルされました。",
  "console.run.deleted": "{job}は削除されました。",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
