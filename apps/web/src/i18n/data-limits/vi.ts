import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (vi). */
export const dataLimitsVi = {
  "dl.tab": "Giới hạn dữ liệu",
  "dl.intro":
    "Khu vực dự án, dữ liệu bản đồ của nó và các tệp tải lên được lớn đến đâu; thay đổi có hiệu lực ngay, không cần khởi động lại. Các giới hạn bảo vệ chính máy chủ, như bộ nhớ và thời gian chờ, vẫn nằm trong cài đặt máy chủ.",
  "dl.osmMaxAreaKm2": "Vùng nhập OSM",
  "dl.osmPbfMaxMb": "Cỡ tệp OSM",
  "dl.areaMaxMb": "Dữ liệu vùng dự án",
  "dl.demMaxAreaKm2": "Vùng nhập độ cao",
  "dl.demUploadMaxMb": "Cỡ tệp độ cao",
  "dl.populationMaxAreaKm2": "Vùng nhập dân số",
  "dl.populationUploadMb": "Cỡ tệp dân số",
  "dl.mslabMaxMb": "Cỡ tệp dự án",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Đang áp dụng: {value} {unit}, đặt tại đây.",
  "dl.inForceDefault": "Đang áp dụng: {value} {unit}, mặc định của máy chủ.",
  "dl.serverDefault": "Mặc định của máy chủ: {value} ({env}).",
  "dl.range": "Cho phép: từ {min} đến {max}.",
  "dl.emptyHint":
    "Để trống ô để dùng mặc định của máy chủ. Cả một quốc gia ở mức chi tiết đầy đủ cần hàng chục gigabyte: hãy vẽ hành lang ở chế độ “Chỉ đường chính và đường sắt”.",
} satisfies DataLimitsMessages;
