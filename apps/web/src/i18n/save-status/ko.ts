import type { SaveStatusMessages } from "./en";

/** Save symbol messages (ko). */
export const saveStatusKo = {
  "save.savedAt": "{time}에 저장됨",
  "save.notSaved": "저장 안 됨",
  "save.notSavedYet": "아직 저장 안 됨",
  "save.noConnection": "연결 없음",
  "save.noServer": "서버에 연결되어 있지 않습니다.",
  "save.deviceOfflineShort": "기기 오프라인",
  "save.deviceOffline": "이 기기는 오프라인입니다.",
  "save.reconnecting": "다시 연결 중…",
  "save.connected": "연결됨",
  "save.conflictShort": "저장 충돌",
  "save.kept.one": "도면 {count}개가 저장될 때까지 이 기기에 보관됩니다.",
  "save.kept.other": "도면 {count}개가 저장될 때까지 이 기기에 보관됩니다.",
  "save.notKept.one":
    "도면 {count}개를 이 기기에 보관하지 못했습니다. 저장될 때까지 이 페이지를 열어 두세요.",
  "save.notKept.other":
    "도면 {count}개를 이 기기에 보관하지 못했습니다. 저장될 때까지 이 페이지를 열어 두세요.",
  "save.discarded": "버린 변경 내용 (상대방 것 사용)",
  "save.bringBack": "되돌리기: {drawing} ({time})",
  "save.details": "저장 및 연결",
  "save.connection": "연결",
  "save.changes": "변경 사항",
} satisfies SaveStatusMessages;
