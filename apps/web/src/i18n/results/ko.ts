import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ko). */
export const resultsKo = {
  "results.saved": "프로젝트와 함께 저장됨.",
  "results.savedAt": "프로젝트와 함께 저장됨, {when}에 계산됨.",
  "results.stale": "오래됨: 계산 이후 의존하는 항목이 변경되었습니다.",
  "results.staleAt": "오래됨: {when}에 계산된 이후 의존하는 항목이 변경되었습니다.",
  "results.recalculate": "다시 계산",
  "results.recalculating": "다시 계산하는 중…",
  "results.saveFailed": "프로젝트와 함께 저장할 수 없습니다: {error}",
  "results.noRun":
    "{scenario}의 전체 시뮬레이션이 아직 없습니다. 실행되기 전까지 이용객 수는 공식 추정치에서 나옵니다.",
  "results.openSimLab": "Sim Lab 열기",
  "results.fromRun": "이용객 수는 {when} 전체 시뮬레이션에서 나왔습니다.",
  "results.fromOlderRun": "이용객 수는 Sim Lab에서 선택한 {when}의 전체 시뮬레이션 결과입니다(최신 아님).",
  "results.changedSinceRun":
    "{when}의 전체 시뮬레이션 이후 프로젝트가 바뀌었습니다. 표를 업데이트하려면 Sim Lab에서 다시 실행하세요.",
  "results.calculating": "계산 중",
  "results.step.railway": "철도 구축 중",
  "results.step.service": "평일 운행 계획 중",
  "results.step.timetable": "시간표 계획 중: {day}",
  "results.step.timetables": "시간표 계획 중",
  "results.step.costs": "비용 산정을 위한 물량 계산 중",
  "results.step.benefits": "편익 산정을 위한 통행 시간 계산 중",
  "results.timeLeft": "약 {time} 남음",
  "results.sec": "{n}초",
  "results.min": "{n}분",
  "results.waitingMapData": "OpenStreetMap 지도 데이터를 기다리는 중",
  "results.done": "완료",
  "results.staleBar": "표, 비용, 시간표, 노선 약도가 최신이 아닙니다: 계산 이후 프로젝트가 변경되었습니다.",
  "results.notCalculated": "아직 계산되지 않음: 이 철도에서 아직 아무것도 계산되지 않았습니다.",
  "results.notCalculatedRun":
    "아직 계산되지 않음: 이 철도에서 아직 아무것도 계산되지 않았습니다. 계산하려면 Sim Lab에서 실행하세요.",
  "results.staleBarRun":
    "표, 비용, 시간표, 노선 약도가 최신이 아닙니다: 계산 이후 프로젝트가 변경되었습니다. 업데이트하려면 Sim Lab에서 실행하세요.",
} satisfies ResultsMessages;
