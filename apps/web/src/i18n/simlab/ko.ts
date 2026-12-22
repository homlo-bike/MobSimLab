import { simlabEn } from "./en";

/** ko messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabKo: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "전체 시스템 또는 한 시간대를 서버에서 시뮬레이션합니다. 콘솔에 각 단계가 실행되는 대로 표시됩니다.",
  "simlab.full": "전체 시뮬레이션",
  "simlab.period": "한 시간대",
  "simlab.check.capacity": "최대 수용 능력 찾기",
  "simlab.check.ridership": "이용객 추정",
  "simlab.check.peaks": "도로 피크 시뮬레이션",
  "simlab.check.conflicts": "차량 충돌 세기",
  "simlab.run": "시뮬레이션 실행",
  "simlab.noLines": "먼저 노선을 추가하세요",
  "simlab.journeyFirst": "먼저 전체 시뮬레이션을 실행하세요.",
  "simlab.step": "{total}단계 중 {n}단계: {step}",
  "simlab.step.calendar": "일 수치",
  "simlab.step.movement": "이동, {day}",
  "simlab.step.capacity": "수용 능력, {period}",
  "simlab.step.road": "도로 피크, {peak}",
  "simlab.step.ridership": "이용객 수",
  "simlab.ridership.full": "하루 {trips}회 통행, 그중 대중교통 {transit}회 ({zones}개 존).",
  "simlab.ridership.quick":
    "빠른 추정: 하루 {trips}회 통행, 그중 대중교통 {transit}회 ({zones}개 존, 속도를 위해 묶음).",
  "simlab.ridership.note": "이용객 수를 모델링하지 못했습니다: {note}.",
  "simlab.done": "시뮬레이션이 완료되었습니다.",
  "simlab.paused": "시뮬레이션이 일시 정지되었습니다.",
  "simlab.stopped": "시뮬레이션이 중지되었습니다.",
  "simlab.pause": "일시 정지",
  "simlab.resume": "재개",
  "simlab.saved": "저장된 시뮬레이션",
  "simlab.none": "저장된 시뮬레이션이 아직 없습니다.",
  "simlab.status.paused": "일시 정지됨",
  "simlab.stopFirst": "먼저 중지하세요",
  "simlab.replay": "재생",
  "simlab.day": "일",
  "simlab.time": "시간",
  "simlab.prefs.title": "시뮬레이션",
};
