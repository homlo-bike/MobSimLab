import type { RailGuardMessages } from "./en";

/** Rail guard messages (ja). */
export const railGuardJa = {
  "railGuard.title": "エージェントによる鉄道の保存",
  "railGuard.help":
    "鉄道を直接保存するすべてのエージェントが守るルールです。人による保存は制限されず、変更をレビュー用に提案するエージェントも対象外です。",
  "railGuard.tracks": "保護された線路",
  "railGuard.tracksHelp":
    "エージェントが変更・削除できず、その上の分岐器を追加・変更・削除できない線路ID。カンマで区切ります。空欄：なし。",
  "railGuard.move": "1回の保存での分岐器の最大移動量（m）",
  "railGuard.moveHelp": "空欄：制限なし。",
  "railGuard.cooldown": "人が鉄道を保存した後の待機時間（分）",
  "railGuard.cooldownHelp": "人が保存した後、この時間はエージェントが鉄道を保存できません。空欄：待機なし。",
  "railGuard.saved": "ルールを保存しました。",
  "railGuard.owners": "これらのルールはプロジェクトのオーナーのみが変更できます。",
  "railGuard.badTracks": "線路IDはカンマ区切りの整数です。",
} satisfies RailGuardMessages;
