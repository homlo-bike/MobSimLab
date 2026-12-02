import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ko). */
export const consoleKo = {
  "console.tag.log": "로그",
  "console.tag.serverLog": "서버",
  "console.tag.webLog": "웹 앱",
  "console.resize": "드래그하여 콘솔 높이 변경",
  "settings.consoleLogs": "콘솔에 로그 표시",
  "settings.consoleLogs.about": "문제를 찾기 위한 서버와 이 웹 앱의 로그 줄",
  "settings.webLogLevel": "웹 앱 로그 수준",
  "settings.serverLogLevel.adminOnly":
    "서버는 자체 로그 수준 이상의 줄을 기록합니다. 관리자만 변경할 수 있습니다.",
  "console.source.calculations": "계산",
  "console.run.capacity": "용량 테스트",
  "console.run.sweep": "설정 스윕",
  "console.run.road": "도로 시뮬레이션",
  "console.run.calendar": "캘린더 실행",
  "console.run.demand": "수요 모델",
  "console.run.queued": "{job}이(가) 서버를 기다리는 중입니다.",
  "console.run.running": "{job}이(가) 서버에서 시작되었습니다.",
  "console.run.progress": "{job}: {percent}% 완료.",
  "console.run.ready": "{job}이(가) 준비되었습니다.",
  "console.run.cancelled": "{job}이(가) 취소되었습니다.",
  "console.run.deleted": "{job}이(가) 삭제되었습니다.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
