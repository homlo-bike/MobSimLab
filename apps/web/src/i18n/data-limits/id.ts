import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (id). */
export const dataLimitsId = {
  "dl.tab": "Batas data",
  "dl.intro":
    "Seberapa besar area proyek, data petanya, dan berkas yang diunggah boleh; perubahan berlaku saat itu juga, tanpa memulai ulang. Batas yang melindungi server itu sendiri, seperti memori dan batas waktu, tetap di pengaturan server.",
  "dl.osmMaxAreaKm2": "Area impor OSM",
  "dl.osmPbfMaxMb": "Ukuran berkas OSM",
  "dl.areaMaxMb": "Data area proyek",
  "dl.demMaxAreaKm2": "Area impor elevasi",
  "dl.demUploadMaxMb": "Ukuran berkas elevasi",
  "dl.populationMaxAreaKm2": "Area impor penduduk",
  "dl.populationUploadMb": "Ukuran berkas penduduk",
  "dl.mslabMaxMb": "Ukuran berkas proyek",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Berlaku: {value} {unit}, diatur di sini.",
  "dl.inForceDefault": "Berlaku: {value} {unit}, bawaan server.",
  "dl.serverDefault": "Bawaan server: {value} ({env}).",
  "dl.range": "Diizinkan: {min} sampai {max}.",
  "dl.emptyHint":
    "Biarkan kolom kosong untuk memakai bawaan server. Satu negara penuh dengan detail lengkap butuh puluhan gigabyte: gambar koridor sebagai “Hanya jalan utama dan rel kereta”.",
} satisfies DataLimitsMessages;
