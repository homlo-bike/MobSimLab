import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ko). */
export const dataLimitsKo = {
  "dl.tab": "데이터 한도",
  "dl.intro":
    "프로젝트 영역, 그 지도 데이터, 업로드 파일의 최대 크기이며 변경은 재시작 없이 바로 적용됩니다. 메모리와 시간 제한처럼 서버 자체를 보호하는 한도는 서버 설정에 남습니다.",
  "dl.osmMaxAreaKm2": "OSM 가져오기 영역",
  "dl.osmPbfMaxMb": "OSM 파일 크기",
  "dl.areaMaxMb": "프로젝트 영역 데이터",
  "dl.demMaxAreaKm2": "고도 가져오기 영역",
  "dl.demUploadMaxMb": "고도 파일 크기",
  "dl.populationMaxAreaKm2": "인구 가져오기 영역",
  "dl.populationUploadMb": "인구 파일 크기",
  "dl.mslabMaxMb": "프로젝트 파일 크기",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "적용 중: {value} {unit}, 여기서 설정.",
  "dl.inForceDefault": "적용 중: {value} {unit}, 서버 기본값.",
  "dl.serverDefault": "서버 기본값: {value} ({env}).",
  "dl.range": "허용 범위: {min}~{max}.",
  "dl.emptyHint":
    "서버 기본값을 쓰려면 칸을 비워 두세요. 나라 전체를 전체 상세로 담으면 수십 GB가 필요합니다. 회랑은 ‘주요 도로와 철도만’으로 그리세요.",
} satisfies DataLimitsMessages;
