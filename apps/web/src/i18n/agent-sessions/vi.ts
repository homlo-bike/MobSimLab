import type { AgentSessionsMessages } from "./en";

/** Agent session messages (vi). */
export const agentSessionsVi = {
  "session.project": "Các dự án tác tử này làm việc",
  "session.choose": "Chọn một hoặc nhiều dự án",
  "session.account": "Không có dự án: phiên tài khoản",
  "session.help":
    "Tác tử chỉ làm việc trong các dự án bạn chọn và không chạm tới dự án nào khác. Phiên tài khoản không đọc dự án nào: nó chỉ có thể liệt kê, tạo, sao chép và mở tệp dự án.",
  "session.inProject": "Dự án: {projects}",
  "session.accountBadge": "Phiên tài khoản: chỉ liệt kê, tạo, sao chép và mở dự án",
} satisfies AgentSessionsMessages;
