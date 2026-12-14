import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ko). */
export const workspaceUiKo = {
  "checks.menu": "검사",
  "checks.menuCount": "검사: 오류 {errors}개, 경고 {warnings}개",
  "checks.title": "모든 모드의 검사",
  "checks.none":
    "아직 검사할 항목이 없습니다. 노선, 철도 또는 차고지를 그리면 검사 결과가 여기에 표시됩니다.",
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
  "checks.lastOpened": "마지막으로 열었을 때 기준",
  "checks.ruleDetail": "규칙: {rule} · {cite}",
  "checkRule.stop_spacing": "정류장 간격",
  "checkRule.stop_near_junction": "교차로 바로 앞 정류장",
  "checks.customGroup": "자체 규칙",
  "checks.customMin": "{rule}: {what}은(는) {value}로 최솟값 {limit}보다 작습니다.",
  "checks.customMax": "{rule}: {what}은(는) {value}로 최댓값 {limit}보다 큽니다.",
  "checkRule.brt_corridor": "BRT 회랑 배치",
  "checks.brtSide":
    "{line}: 전용로가 연석 쪽에 있어 회전·주차 차량과 화물 하역이 방해합니다. BRT Standard는 도로 중앙의 전용로에 가장 높은 점수를 줍니다.",
  "checks.brtNoPassing":
    "{line}: 정거장에 추월 차로가 없어 승강장의 버스가 뒤 버스를 막고 급행 노선이 추월할 수 없습니다. BRT Standard는 정거장 추월 차로를 권장합니다.",
  "checkRule.stop_length": "승하차 구역에 대한 정류장 길이",
  "checkRule.step_free_stops": "정류장의 단차 없는 승차",
  "checks.stopShort":
    "{line}: 정류장 {stop}의 길이는 {length}이지만 {vehicle} 차량의 승하차 구역 {areas}곳에는 {need}가 필요합니다. 버스가 정류장 뒤 차로에 줄을 섭니다.",
  "checks.stopStepUp":
    "{line}: 정류장 {stop}: 연석 높이 {kerb}, 차량 바닥 {floor}, 오르는 단차 {step}로 {limit}를 넘습니다. 단차 없는 승차를 위해 연석을 높이세요.",
  "checks.stopStepDown":
    "{line}: 정류장 {stop}: 연석 높이 {kerb}가 차량 바닥 {floor}보다 {step} 높아 {limit}를 넘습니다. 연석을 낮추지 않으면 문이 그 위로 열리지 않습니다.",
  "checkRule.platform_width": "승강장 폭",
  "checkRule.platform_alignment": "곡선이나 경사 위 승강장",
  "checks.platformWidthSide":
    "{mode}: 상대식 승강장 폭 {width}이 최소 {min}보다 좁습니다({stations}). 기다리는 사람들이 가장자리 위험 구역에 몰립니다. 설계 규칙에서 넓히세요.",
  "checks.platformWidthIsland":
    "{mode}: 섬식 승강장 폭 {width}이 최소 {min}보다 좁습니다({stations}). 기다리는 사람들이 양쪽 가장자리 위험 구역에 몰립니다. 설계 규칙에서 넓히세요.",
  "checkRule.transfer_walk": "환승 보행 거리",
  "checks.transferWalk":
    "{a}와 {b}는 교차하지만 가장 가까운 정류장 {from}와 {to}가 {distance} 떨어져 있어 {limit}보다 멉니다. 환승하는 승객이 멀리 걸어야 합니다. 교차 지점 근처에 두 노선의 정류장을 두세요.",
  "checks.spacingShort":
    "{line}: 정류장 {from}와 {to} 사이가 {distance}로, 최소 간격 {limit}보다 가깝습니다.",
  "checks.spacingLong": "{line}: 정류장 {from}와 {to} 사이가 {distance}로, 최대 간격 {limit}보다 멉니다.",
  "checkRule.curve_radius": "곡선 반경",
  "checkRule.gradient": "최대 기울기",
  "checkRule.platform_length": "가장 긴 열차를 위한 승강장 길이",
  "checkRule.track_clearance": "선로 간 거리",
  "checkRule.switch_placement": "분기기는 직선·평탄 선로에",
  "checkRule.signal_spacing": "신호 간격과 제동 거리",
  "checkRule.level_crossings": "건널목",
  "checkRule.terminus_turnback": "노선 끝의 회차",
  "checkRule.stabling_length": "유치선 길이",
  "checkRule.street_running": "도로 교통 속 트램",
  "checkRule.cycling_and_rails": "자전거 이용자와 트램 레일",
  "checkRule.dedicated_lanes": "도로 교통 속 버스",
  "checkRule.line_directness": "직선적인 경로",
  "checkRule.swept_path": "회전 구간과 정류장의 회전 궤적",
  "checks.streetLine": "도로 노선 · {name}",
  "checks.railway": "철도",
  "checks.depot": "차고지 · {name}",
  "undo.undo": "실행 취소",
  "undo.redo": "다시 실행",
  "tour.checks.title": "검사",
  "tour.checks.body":
    "종 모양 버튼은 모든 모드의 검사를 오류부터 보여 줍니다: 도로 노선, 철도, 차고지, 플러그인 노선. 하나를 선택하면 위치를 보여 줍니다.",
  "settings.serverTab": "서버",
  "settings.server.local":
    "MobSimLab이 이 컴퓨터에서 실행 중입니다. 대신 이 앱을 백그라운드에서 실행되는 MobSimLab 서버(예: Docker 서버)에 연결할 수 있습니다.",
  "settings.server.address": "서버 주소",
  "settings.server.connect": "연결",
  "settings.server.note":
    "앱이 서버를 확인하고 전환하기 전에 묻습니다. 이 컴퓨터의 프로젝트는 여기에 남습니다. .mslab 파일로 저장하여 옮기세요. 앱 설정(⌘, 또는 Ctrl+,)에서 되돌릴 수 있습니다.",
} satisfies WorkspaceUiMessages;
