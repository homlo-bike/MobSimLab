import type { storyEn } from "./en";

/** vi messages of the story map (#290); see ./en.ts. */
export const storyVi: Record<keyof typeof storyEn, string> = {
  "tab.story": "Câu chuyện",
  "drawing.story": "bản đồ câu chuyện",
  "story.title": "Bản đồ câu chuyện",
  "story.intro":
    "Kể dự án như một câu chuyện: mỗi chương đưa bản đồ tới một nơi, hiện các lớp đã chọn và một đoạn văn. Trình bày toàn màn hình trước hội đồng hoặc người dân.",
  "story.introView":
    "Xem lần lượt câu chuyện của dự án: mỗi chương di chuyển bản đồ và hiện đoạn văn của nó. Trình bày toàn màn hình.",
  "story.present": "Trình bày",
  "story.add": "Thêm chương",
  "story.full": "Một câu chuyện có tối đa {n} chương.",
  "story.newTitle": "Chương {n}",
  "story.untitled": "Chương không tên",
  "story.empty": "Dự án này chưa có câu chuyện.",
  "story.emptyEdit":
    "Chưa có chương nào. Đưa bản đồ tới nơi câu chuyện bắt đầu, chọn các lớp trong Lớp bản đồ, rồi thêm một chương.",
  "story.chapters": "Các chương",
  "story.edit": "Chương",
  "story.chapter": "chương",
  "story.chapterTitle": "Tiêu đề",
  "story.text": "Nội dung",
  "story.textHint": "Để một dòng trống để bắt đầu đoạn mới.",
  "story.useView": "Dùng góc nhìn bản đồ hiện tại",
  "story.clearView": "Clear map view",
  "story.layersHint": "Khi một chương đang mở, Lớp bản đồ quyết định các lớp chương đó hiện.",
  "story.moveUp": "Lên",
  "story.moveDown": "Xuống",
  "story.delete": "Xóa",
  "story.confirmDelete": "Xóa chương “{name}”?",
  "story.stop": "Dừng trình bày",
  "story.counter": "Chương {n}/{total}",
  "story.previous": "Trước",
  "story.next": "Tiếp",
  "story.end": "Kết thúc",
};
