import type { Guide } from "./types";

/** The guide to the whole app in Vietnamese (see `en.ts`). */
export const guideVi: Guide = [
  {
    id: "start",
    title: "Bắt đầu",
    body: [
      "MobSimLab cho phép bạn lập kế hoạch giao thông công cộng trên bản đồ thật: vẽ các tuyến xe buýt, xe điện, tàu điện ngầm và đường sắt, kiểm tra xem chúng có chạy đúng giờ không, và ước tính chi phí cũng như lợi ích của chúng.",
      "**Trang chủ dự án** liệt kê các dự án bạn có thể mở. **Dự án mới** hỏi tên, khu vực, điểm xuất phát (mạng trống hoặc bản sao của dự án khác) và các phương thức bạn định dùng; sau đó dự án mở ra ở **Tạo**. Mở menu của dự án (nút ⋯, nhấp chuột phải, hoặc nhấn giữ trên điện thoại) để đổi tên, chia sẻ, quản lý quyền truy cập, nhân bản, lưu trữ hoặc xóa nó, hoặc chọn **Lưu thành tệp .mslab**, tệp chứa toàn bộ dự án để bạn giữ một bản sao hoặc chuyển sang MobSimLab khác.",
      "Chủ sở hữu và người chỉnh sửa thay đổi dự án; người bình luận thêm bình luận; người xem chỉ xem. Vai trò của bạn trong mỗi dự án hiện trên thẻ của dự án đó.",
    ],
  },
  {
    id: "top-bar",
    title: "Thanh trên cùng",
    body: [
      "**MSL** đưa bạn về trang chủ dự án (trên điện thoại, mũi tên quay lại làm việc này). Bên cạnh là tên dự án: nếu bạn được phép thay đổi dự án, hãy nhấp vào tên để đổi, rồi nhấn Enter hoặc nhấp chỗ khác để giữ tên mới, hoặc nhấn Escape để giữ nguyên như cũ.",
      "Biểu tượng sau tên cho biết công việc của bạn đã được lưu chưa. Mọi thứ được lưu ngay sau mỗi thay đổi; không có nút Lưu. **Dấu tích xanh** nghĩa là đã lưu, **mũi tên xám** nghĩa là đang lưu, **cảnh báo vàng** nghĩa là mất kết nối và thay đổi của bạn được giữ trên thiết bị này trong khi MobSimLab tiếp tục thử, còn **lỗi đỏ** nghĩa là máy chủ từ chối thay đổi: nhấp vào để thử lại. Di con trỏ lên biểu tượng để đọc chi tiết.",
      "Tiếp theo là các tab: **Sim Lab**, **Tạo**, **Sơ đồ**, **GIS**, **Bảng** và **Tùy chọn**, cộng với một tab cho mỗi plugin dự án sử dụng. Trên điện thoại, chúng nằm ở dưới cùng màn hình.",
      "Bên phải là **Hoàn tác** và **Làm lại** (hoặc ⌘Z hay Ctrl+Z, và ⌘⇧Z hay Ctrl+Y), **Lịch sử phiên bản**, những người đang mở dự án, và ảnh của bạn, mở menu của bạn.",
    ],
  },
  {
    id: "menu",
    title: "Menu của bạn",
    body: [
      "Nhấp vào ảnh của bạn ở góc trên bên phải. Ảnh lấy từ đăng nhập của tổ chức bạn (ví dụ Authentik); khi bạn đổi ảnh ở đó, MobSimLab hiện ảnh mới trong vòng một giờ hoặc ở lần đăng nhập tiếp theo. Không có ảnh, bạn thấy chữ cái đầu của tên.",
      "**Cài đặt người dùng** hiện tên, địa chỉ e-mail và vai trò của bạn từ đăng nhập, cùng ngôn ngữ của bạn. Tab **Cài đặt ứng dụng** trong đó chứa giao diện (sáng, tối hoặc theo thiết bị), vùng chạm lớn hơn, giảm chuyển động và các tuyến đường sắt hiện có trên bản đồ. Cài đặt được lưu vào tài khoản của bạn nên đi theo bạn sang các thiết bị khác.",
      "**Tác tử đã kết nối** liệt kê các ứng dụng AI bạn đã kết nối. Chủ sở hữu và quản trị viên còn thấy **Cài đặt quản trị**: người dùng, quy tắc đăng ký và nhật ký kiểm toán.",
      "**Hướng dẫn** mở văn bản này, **Xem hướng dẫn** (trong dự án) lần lượt chỉ vào từng phần của màn hình, và **Giới thiệu MobSimLab** cho biết phiên bản, giấy phép và liên kết tới mã nguồn và tài liệu.",
    ],
  },
  {
    id: "map",
    title: "Bản đồ",
    body: [
      "Kéo để di chuyển, cuộn hoặc chụm để thu phóng, và kéo bằng chuột phải hoặc bằng hai ngón để xoay và nghiêng. Ô **tìm kiếm** tìm một thị trấn, đường phố, nhà ga hoặc địa chỉ.",
      "Nút **Lớp** liệt kê mọi lớp mà bản đồ có thể hiển thị: đường ray, ga, tuyến dịch vụ, trạm xe buýt, depot, cấu hình đường phố và vùng của dự án, các lớp của công cụ đang mở, lớp hỗ trợ (tòa nhà gần mạng lưới, đường phố các tuyến sử dụng) và hình ảnh. Lớp trên cùng được vẽ ở trên: kéo một lớp bằng tay nắm để đổi thứ tự, bật hoặc tắt lớp và mở phần cài đặt của lớp để chỉnh độ mờ (với hình ảnh còn có chế độ hòa trộn như nhân cho đổ bóng địa hình). Bên dưới, nhóm bản đồ nền hoạt động tương tự và luôn nằm dưới các lớp: bản đồ OpenFreeMap (kiểu được chọn trong cài đặt), tên địa danh và đường phố, và từng ảnh chụp từ trên không hoặc vệ tinh. Hãy bật bao nhiêu tùy nhu cầu và sắp xếp chúng, ví dụ ảnh chụp từ trên không nằm trên bản đồ với tên hiển thị ở trên cùng.",
    ],
  },
  {
    id: "street-lines",
    title: "Tạo: tuyến đường phố",
    body: [
      "Trong **Tạo**, chọn **Tuyến đường phố** để vẽ các tuyến xe buýt, BRT, xe buýt điện và xe buýt liên tỉnh trên đường phố. Phóng to đến mức đường phố; các đường tự tải khi bạn di chuyển bản đồ.",
      "Chọn phương thức và đặt tên cho tuyến, rồi nhấp vào bản đồ để đặt điểm dừng: lộ trình đi theo những đường mà phương tiện được phép dùng, từ điểm dừng này tới điểm dừng khác. Kéo một điểm dừng để di chuyển nó. Bảng hiện chiều dài tuyến, thời gian chạy, giãn cách, lịch chạy và depot, và liệt kê mọi vấn đề.",
      "**Depot** là một phần của công cụ tuyến đường phố: đặt một depot và bố trí bãi đỗ và công trình của nó; các tuyến bắt đầu và kết thúc ngày làm việc ở đó.",
    ],
  },
  {
    id: "railways",
    title: "Tạo: đường sắt",
    body: [
      "Chọn **Tuyến đường sắt** để thiết kế theo tỉ lệ các tuyến xe điện, đường sắt nhẹ, tàu điện ngầm, tàu ngoại ô, khu vực, liên tỉnh và cao tốc: nhà ga, đường ray, ghi và điểm giao.",
      "Chọn phương thức trước: khổ ray, khoảng cách giữa các đường, bán kính đường cong, độ dốc, tốc độ và sân ga đều lấy từ đó. Vẽ các nhà ga, rồi đường ray giữa chúng, và thêm ghi ở nơi các tuyến gặp nhau. Trình chỉnh sửa kiểm tra bản vẽ theo quy tắc thiết kế của phương thức khi bạn làm và hiện cao độ và độ dốc dọc đường ray.",
      "Các tuyến chạy trên đường ray: đặt cho mỗi tuyến điểm dừng, tàu và giãn cách, rồi nhấn **Chạy mô phỏng** trong Sim Lab để lập biểu đồ. Sim Lab, Sơ đồ và Bảng đọc các tuyến đã lập.",
      "Các công cụ khác của plugin trong dự án, như cáp treo, phà hay xe đạp chở hàng, xuất hiện bên cạnh Tuyến đường phố và Tuyến đường sắt.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Kiểm tra hệ thống** chạy dự án trên máy chủ: một **Mô phỏng đầy đủ** qua các năm mô phỏng, hoặc **Một khoảng thời gian** trong một ngày. Đánh dấu những gì cần tính: **Tìm sức chứa tối đa**, **Ước tính lượng khách**, **Mô phỏng giờ cao điểm đường phố** (các tuyến đường phố trong dòng xe, từ depot ra và quay về) và **Đếm xung đột xe**.",
      "Bảng tin nhắn hiển thị từng bước khi chạy; sau đó xem phát lại trên bản đồ. Các năm mô phỏng được đặt trong **Tùy chọn**, **Lịch và năm**.",
      "**Thời gian hành trình A → B** lập hành trình từ cửa đến cửa trên mạng lưới của bạn sau khi đã chạy một mô phỏng đầy đủ: nhấp A, rồi B, và chọn **Khởi hành lúc** hoặc **Đến trước**.",
      "Các lần chạy được giữ trong **Mô phỏng đã lưu** cùng kịch bản đã chạy, để người khác có thể mở. Các Bảng lấy lượng hành khách từ mô phỏng đầy đủ mới nhất có **Ước tính lượng khách**. Để dùng một lần cũ hơn, bấm **Hiện trong Bảng** bên dưới nó.",
    ],
  },
  {
    id: "schematic",
    title: "Sơ đồ",
    body: [
      "Tab **Sơ đồ** vẽ tất cả các tuyến của dự án thành bản đồ giao thông, với các đoạn thẳng và 45° và các nhà ga dùng chung làm điểm trung chuyển, và vẽ từng tuyến riêng thành bản đồ dạng dải. Các điểm dừng của những tuyến khác nhau có cùng tên và ở gần nhau là một nhà ga. Xuất các bản đồ thành ảnh và vẽ vùng giá vé trên bản đồ mạng để áp dụng giá vé theo vùng.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Đường phố**: chạm vào một con phố để tự bố trí từng đoạn (làn xe buýt, xe đạp và tàu điện, tốc độ, dây điện trên cao), ở nơi OpenStreetMap sai hoặc để thử một thay đổi. Các công cụ tuyến và mô phỏng đường bộ dùng bố trí của bạn.",
      "**Khu vực**: vẽ hoặc nhập các khu vực và nhập những gì bạn biết về chúng (dân số, việc làm, giá đất), được ưu tiên hơn dữ liệu mở. Bên dưới, **Dân số** nhập WorldPop hoặc GHSL, hoặc tệp của bạn, và chọn lớp mà dự án dùng.",
      "**Vùng nhu cầu** là các vùng của mô hình nhu cầu. Bên dưới, **Đi bộ đến trạm dừng** đo vùng phủ đi bộ và khoảng cách điểm dừng, còn **Khả năng tiếp cận điểm đến** đo nơi mọi người có thể đến. Bản đồ tiếng ồn là một lớp: bật nó bằng nút lớp.",
    ],
  },
  {
    id: "tables",
    title: "Bảng",
    body: [
      "Tab **Bảng** mở đầu bằng tóm tắt của mạng, khối lượng hạ tầng, và dịch vụ cùng đội xe. Tiếp đến là **bảng chi phí** (chi phí xây dựng và vận hành hằng năm, thấp, trung bình và cao), **bảng lợi ích** (lượng hành khách, GDP, giá trị đất, thu thuế và khả năng tiếp cận việc làm và dịch vụ), **mô hình nhu cầu**, **doanh thu vé** và **thẩm định**, so sánh chi phí với lợi ích từng năm, kèm kiểm tra độ nhạy và phân tích đa tiêu chí.",
      "Các con số là ước tính có cơ sở để đặt dự án vào bối cảnh, không phải ngân sách hay dự báo. Mọi giá trị phía sau chúng đều có thể thay đổi cho dự án, với nguồn hiển thị bên cạnh.",
    ],
  },
  {
    id: "preferences",
    title: "Tùy chọn",
    body: [
      "Tab **Tùy chọn** chứa những gì áp dụng cho cả dự án: mô tả và khu vực, đơn vị tiền tệ, thời gian chạy trong giao thông, quy tắc thiết kế theo phương thức, phương tiện (các phương tiện trong danh mục mà dự án dùng, phương tiện của riêng bạn và đội xe), lịch và các năm, các giá trị của mô hình nhu cầu, và các plugin dự án sử dụng. Thay đổi ở đó áp dụng ở mọi nơi giá trị được dùng; **Dùng giá trị thư viện** đặt lại một giá trị.",
      "**Khu vực dự án** và **Dữ liệu bản đồ** (OpenStreetMap và độ cao địa hình được tải về hay đọc trực tiếp) nằm ở đầu thẻ.",
    ],
  },
  {
    id: "checks",
    title: "Kiểm tra và bình luận",
    body: [
      "Thẻ **Kiểm tra** của bảng tin nhắn, ở cuối màn hình, liệt kê các kiểm tra của mọi phương thức, lỗi trước, kèm các tuyến, đường sắt và depot liên quan. Chọn một mục để đi tới đó.",
      "Người bình luận, Người chỉnh sửa và Chủ sở hữu có thể để lại bình luận trên bản đồ và bản vẽ. Thẻ **Bình luận** của bảng tin nhắn liệt kê chúng.",
    ],
  },
  {
    id: "agents",
    title: "Tác tử AI",
    body: [
      "Kết nối Claude hoặc ứng dụng khác nói giao thức Model Context Protocol (MCP) từ **Tác tử đã kết nối** trong menu của bạn, và nhờ nó dựng các kịch bản điểm dừng và tuyến, kiểm tra theo quy tắc đi bộ, cải thiện và so sánh chúng. Tác tử dùng tài khoản AI của riêng bạn; MobSimLab không bao giờ chạy hay trả tiền cho một mô hình AI. Bạn có thể xem tác tử đã làm gì và ngắt kết nối bất cứ lúc nào.",
    ],
  },
  {
    id: "more",
    title: "Trợ giúp thêm",
    body: [
      "Tài liệu đầy đủ, với mọi giá trị và phương pháp, có liên kết từ **Giới thiệu MobSimLab** trong menu của bạn. Nếu có gì không hoạt động như mô tả, **Báo cáo sự cố** cũng ở đó.",
    ],
  },
];
