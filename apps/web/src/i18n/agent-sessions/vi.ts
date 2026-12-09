import type { AgentSessionsMessages } from "./en";

/** Agent session messages (vi). */
export const agentSessionsVi = {
  "session.project": "Dự án",
  "session.choose": "Chọn một dự án",
  "session.account": "Không có dự án: phiên tài khoản",
  "session.help":
    "Tác tử chỉ làm việc trong dự án này và không chạm tới dự án nào khác của bạn. Phiên tài khoản không đọc dự án nào: nó chỉ có thể liệt kê, tạo, sao chép và mở tệp dự án. Để làm việc trong dự án khác, hãy kết nối một phiên mới ở đó.",
  "session.inProject": "Dự án: {project}",
  "session.accountBadge": "Phiên tài khoản: chỉ liệt kê, tạo, sao chép và mở dự án",
} satisfies AgentSessionsMessages;
