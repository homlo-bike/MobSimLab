import type { FitMessages } from "./en";

/** Fit report messages (ko). */
export const fitKo = {
  "tnav.demand.fit": "모델 적합도",
  "fit.title": "모델 적합도",
  "fit.intro":
    "전체 시뮬레이션의 평일 승차 인원을 관측값과 비교합니다. GEH가 5 미만이면 잘 맞는 것입니다. GEH는 시간 교통량용이므로 평일 값을 {hours}시간에 나눕니다.",
  "fit.noRun": "비교하려면 Sim Lab에서 승객 수를 켠 전체 시뮬레이션을 실행하세요.",
  "fit.nothing": "아직 관측값이 없습니다. 아래에 정류장별 승차 인원을 입력하세요.",
  "fit.counts": "관측 계수",
  "fit.stations": "입력한 승차 인원",
  "fit.col.set": "관측",
  "fit.col.compared": "비교됨",
  "fit.col.geh": "GEH 5 미만",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} / {total}",
  "fit.col.item": "노선 또는 정류장",
  "fit.col.observed": "관측",
  "fit.col.modelled": "모델",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "노선",
  "fit.kind.stop": "정류장",
  "fit.notInRun": "실행에 없음",
  "fit.rows": "각 계수 ({n})",
  "fit.rowsTyped": "각 정류장 ({n})",
  "fit.shares": "수단 분담",
  "fit.col.mode": "수단",
  "fit.mode.transit": "대중교통",
  "fit.mode.car": "승용차",
  "fit.mode.walk": "도보",
  "fit.mode.cycle": "자전거",
  "fit.carKm": "승용차 평균 통행",
  "fit.typedHelp": "Sim Lab 실행은 정류장별로 입력한 승차 인원에 맞춰 보정됩니다.",
  "fit.remove": "계수 삭제",
  "fit.removeConfirm":
    "가져온 계수 {count}개를 모두 삭제할까요? 다시 가져올 수 있는 것은 AI 에이전트뿐입니다.",
} satisfies FitMessages;
