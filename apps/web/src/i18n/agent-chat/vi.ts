import type { AgentChatMessages } from "./en";

/** Agent chat messages (vi). */
export const agentChatVi = {
  "agentChat.tab": "Tác tử",
  "agentChat.empty":
    "Chưa có tin nhắn. Các tác tử làm việc cho bạn trong dự án này viết ở đây và đọc những gì bạn viết.",
  "agentChat.placeholder": "Viết cho các tác tử của bạn trong dự án này",
  "agentChat.send": "Gửi",
  "agentChat.you": "Bạn",
  "agentChat.private": "Chỉ bạn và các tác tử của bạn trong dự án này thấy cuộc trò chuyện này.",
  "agentChat.newCount": "Tác tử: {count} tin mới",
  "agentChat.all": "Tất cả",
  "agentChat.formerAgent": "Tác tử trước đây",
  "agentChat.emptyPrivate": "Chưa có tin nhắn. Chỉ {name} đọc những gì bạn viết ở đây.",
  "agentChat.placeholderTo": "Chỉ viết cho {name}",
  "agentChat.privateTo": "Chỉ bạn và {name} thấy thẻ này.",
  "agentChat.tabShared": "Trò chuyện",
  "agentChat.newCountShared": "Trò chuyện: {count} mới",
  "agentChat.placeholderShared": "Viết cho mọi người trong dự án; gõ @ để nhắc tên",
  "agentChat.emptyShared": "Chưa có tin nhắn. Mọi thành viên dự án và tác tử của họ đọc và viết ở đây.",
  "agentChat.sharedNote": "Mọi thành viên dự án và tác tử của họ thấy thẻ này, kể cả tin nhắn trước.",
  "agentChat.readOnly": "Vai trò của bạn trong dự án này được đọc nhưng không được viết ở thẻ này.",
  "agentChat.agentOf": "{agent} · tác tử của {person}",
  "agentChat.filter": "Hiện",
  "agentChat.filter.all": "Tất cả",
  "agentChat.filter.people": "Người",
  "agentChat.filter.agents": "Tác tử",
  "agentChat.filter.toMe": "Nhắc đến tôi",
  "agentChat.filter.mine": "Của tôi và tác tử của tôi",
  "agentChat.search": "Tìm trong trò chuyện",
  "agentChat.noMatch": "Không có tin nhắn phù hợp.",
  "agentChat.mentionList": "Người và tác tử để nhắc tên",
  "agentChat.sharedTitle": "Trò chuyện dự án",
  "agentChat.sharedHelp":
    "Thẻ Tất cả của trò chuyện tác tử thường là trò chuyện riêng của mỗi người với tác tử của mình. Mở nó để thành một cuộc trò chuyện cho mọi thành viên và tác tử của họ, nơi họ nhắc nhau bằng @. Các thẻ riêng giữa một người và tác tử của họ vẫn riêng tư.",
  "agentChat.sharedLabel": "Mở thẻ Tất cả cho mọi thành viên và tác tử của họ",
  "agentChat.sharedOwners": "Chỉ Owner của dự án thay đổi được.",
  "agentChat.newMemberNote":
    "Trò chuyện của dự án này mở cho mọi thành viên: người bạn thêm ở đây cũng đọc được tin nhắn trước.",
  "agentChat.newAgentNote":
    "Trong mỗi dự án bạn chọn, tác tử đọc thẻ Tất cả của trò chuyện tác tử, kể cả tin nhắn trước, và nơi Owner đã mở, tin nhắn của mọi người. Nó không bao giờ đọc thẻ riêng của tác tử khác.",
} satisfies AgentChatMessages;
