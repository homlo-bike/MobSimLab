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
      "Tiếp theo là các tab: **Mô phỏng**, **Tạo**, **Sơ đồ**, **GIS**, **Bảng** và **Tùy chọn**, cộng với một tab cho mỗi plugin dự án sử dụng. Trên điện thoại, chúng nằm ở dưới cùng màn hình.",
      "Bên phải là **Hoàn tác** và **Làm lại** (cũng là ⌘Z hoặc Ctrl+Z, và ⌘⇧Z hoặc Ctrl+Y), **chuông** chứa các kiểm tra của mọi phương thức, và ảnh của bạn, mở menu của bạn.",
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
      "Các tuyến khai thác chạy trên đường ray: gán cho mỗi tuyến các điểm dừng, đoàn tàu và giãn cách, rồi **Xuất bản lịch chạy**. Các tuyến đã xuất bản là thứ mà Mô phỏng, Sơ đồ và Bảng đọc.",
      "Các công cụ khác của plugin trong dự án, như cáp treo, phà hay xe đạp chở hàng, xuất hiện bên cạnh Tuyến đường phố và Tuyến đường sắt.",
    ],
  },
  {
    id: "simulator",
    title: "Mô phỏng",
    body: [
      "**Kiểm tra hệ thống** chạy các tuyến của dự án trong khoảng thời gian bạn chọn (giờ cao điểm sáng, buổi trưa, giờ cao điểm chiều, buổi tối hoặc thời gian khác) và cho bạn biết các tuyến đường sắt có vừa với đường ray không, tàu và xe buýt có chạy đúng giờ không, các chậm trễ nhỏ có tự tan không, mỗi tuyến có thể chở bao nhiêu chuyến tàu và mọi người có đủ chỗ không. Xem phần phát lại trên bản đồ.",
      "**Thời gian hành trình A → B** lập kế hoạch hành trình từ cửa đến cửa trên mạng của bạn: nhấp A, rồi B, và chọn **Khởi hành lúc** hoặc **Đến trước**.",
      "**Mô phỏng đường bộ** cho các tuyến đường phố của bạn chạy trong dòng giao thông, có ô tô và đèn tín hiệu, từ depot ra và quay về, trên máy chủ. **Năm** chạy một ngày điển hình cho từng loại ngày và cộng lại theo các năm hoặc ngày bạn chọn.",
      "Các lần chạy được lưu cùng dự án để người khác có thể mở.",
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
      "**Đường phố**: chạm vào một đường để tự bố trí nó, từng đoạn một (làn xe buýt, đường ray xe điện, cấm ô tô), ở nơi OpenStreetMap sai hoặc để thử một thay đổi. Bố trí của bạn được các công cụ tuyến và mô phỏng đường bộ sử dụng. Cùng chế độ xem này đo **vùng đi bộ tiếp cận** quanh các điểm dừng, **khoảng cách giữa các điểm dừng** dọc mỗi tuyến và **bản đồ tiếng ồn**.",
      "**Khu vực**: vẽ hoặc nhập các vùng và điền những gì bạn biết về chúng (dân số, việc làm, giá trị đất), được ưu tiên hơn dữ liệu mở. **Vùng nhu cầu** là các vùng của mô hình nhu cầu.",
      "**Dân số** nhập WorldPop hoặc GHSL, hoặc tệp của bạn, và chọn lớp mà dự án dùng. **Dữ liệu bản đồ** giữ cùng dự án một bản sao của OpenStreetMap và cao độ địa hình, nhờ vậy các công cụ nhanh hơn và mọi người thấy cùng một dữ liệu.",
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
    ],
  },
  {
    id: "checks",
    title: "Kiểm tra và bình luận",
    body: [
      "**Chuông** liệt kê các kiểm tra của mọi phương thức, lỗi lên trước, cùng các tuyến, đường sắt và depot mà chúng nói tới. Chọn một mục để đi tới đó.",
      "Người bình luận, người chỉnh sửa và chủ sở hữu có thể để lại bình luận trên bản đồ và trên bản vẽ; chuông cũng báo cho bạn về các bình luận mới trong dự án của bạn.",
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
