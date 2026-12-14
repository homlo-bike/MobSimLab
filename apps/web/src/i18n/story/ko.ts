import type { storyEn } from "./en";

/** ko messages of the story map (#290); see ./en.ts. */
export const storyKo: Record<keyof typeof storyEn, string> = {
  "tab.story": "스토리",
  "drawing.story": "스토리 맵",
  "story.title": "스토리 맵",
  "story.intro":
    "프로젝트를 이야기처럼 전하세요. 각 장은 지도를 한 장소로 옮기고, 고른 레이어와 글을 보여 줍니다. 의회나 시민 앞에서 전체 화면으로 발표하세요.",
  "story.introView":
    "프로젝트의 이야기를 차례로 보세요. 각 장은 지도를 옮기고 그 글을 보여 줍니다. 전체 화면으로 발표하세요.",
  "story.present": "발표",
  "story.add": "장 추가",
  "story.full": "이야기는 최대 {n}개 장입니다.",
  "story.newTitle": "{n}장",
  "story.untitled": "제목 없는 장",
  "story.empty": "이 프로젝트에는 아직 이야기가 없습니다.",
  "story.emptyEdit":
    "아직 장이 없습니다. 이야기가 시작되는 곳으로 지도를 옮기고 지도 레이어에서 레이어를 고른 다음 장을 추가하세요.",
  "story.chapters": "장 목록",
  "story.edit": "장",
  "story.chapter": "장",
  "story.chapterTitle": "제목",
  "story.text": "글",
  "story.textHint": "빈 줄을 두면 새 문단이 시작됩니다.",
  "story.useView": "지금 지도 보기 사용",
  "story.clearView": "Clear map view",
  "story.layersHint": "장이 열려 있는 동안 지도 레이어가 그 장에 보일 레이어를 정합니다.",
  "story.moveUp": "위로",
  "story.moveDown": "아래로",
  "story.delete": "삭제",
  "story.confirmDelete": "“{name}” 장을 삭제할까요?",
  "story.stop": "발표 끝내기",
  "story.counter": "{total}장 중 {n}장",
  "story.previous": "이전",
  "story.next": "다음",
  "story.end": "끝",
};
