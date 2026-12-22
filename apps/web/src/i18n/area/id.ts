import type { AreaMessages } from "./en";

/** Project area messages (id). */
export const areaId = {
  "aw.title": "Area proyek",
  "aw.editing": "Mengedit area {name}",
  "aw.search": "Cari tempat, seperti Homs, untuk menuju ke sana dan menampilkan wilayah OSM-nya",
  "aw.tools": "Alat gambar",
  "aw.draw": "Gambar poligon",
  "aw.osm": "Wilayah OSM",
  "aw.hint.draw":
    "Ketuk untuk menambah sudut. Ketuk sudut pertama atau tekan Enter untuk menutup poligon. “Hapus sudut terakhir” atau Backspace menghapus sudut terakhir.",
  "aw.hint.edit":
    "Ketuk poligon untuk memilihnya. Seret sudut untuk memindahkannya, seret titik tengah untuk menambah sudut, ketuk sudut lalu pilih “Hapus sudut” untuk menghapusnya.",
  "aw.removeCorner": "Hapus sudut",
  "aw.removeLast": "Hapus sudut terakhir",
  "aw.statArea": "Luas",
  "aw.statDownload": "Perkiraan unduhan",
  "aw.mb": "{mb} MB",
  "aw.limit": "Batas {mb} MB",
  "aw.overLimit":
    "Area ini memuat data peta lebih dari {mb} MB yang boleh dimiliki proyek. Perkecil, atau atur poligon di sepanjang rute ke jalan utama dan rel saja.",
  "aw.polygons": "Poligon",
  "aw.empty":
    "Belum ada poligon. Gambar satu di sekitar setiap tempat yang dicakup proyek, dan satu yang sempit di sepanjang setiap rute antarkota.",
  "aw.detail.full": "Lengkap",
  "aw.detail.main": "Jalan utama dan rel saja",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Nama",
  "aw.detail": "Tingkat detail",
  "aw.fullHelp": "Jalan, jalur, bangunan, sekolah dan rumah sakit, penduduk per 100 m, medan.",
  "aw.mainHelp":
    "Jalan tol, jalan arteri dan utama, rel, medan, penduduk per 1 km. Tanpa bangunan: gambar kota di sepanjang rute sebagai Lengkap untuk peta kebisingan dan akses jalan kaki.",
  "aw.delete": "Hapus poligon",
  "aw.newName": "Area {n}",
  "aw.save": "Simpan area",
  "aw.confirm.title": "Unduh data peta untuk bagian baru?",
  "aw.confirm.body":
    "Baru atau diubah: {list}. Butuh sekitar {mb} MB. Bagian yang dihapus tidak dipakai lagi. Tidak ada yang diunduh sampai Anda mengonfirmasi.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Kembali ke peta",
  "aw.confirm.save": "Simpan dan unduh {mb} MB",
  "aw.confirm.toGeofabrik":
    "Sebuah poligon kini lebih besar dari {max} km², jadi data peta berasal dari Geofabrik, bukan Overpass: unduhan tiap negara yang dijangkau poligon, dipotong sesuai poligon.",
  "aw.select": "Pilih area",
  "aw.selectHint": "Gambar batas proyek di peta. Data peta hanya diunduh di dalamnya.",
  "aw.change": "Ubah area",
  "aw.download": "sekitar {mb} MB data peta",
  "aw.downloadNow": "Unduh data peta sekarang",
  "aw.downloadNowHelp": "Alat kemudian membaca jalan, rel, dan bangunan dari salinan milik proyek.",
  "aw.liveOnlyHelp":
    "Alat akan membaca OpenStreetMap secara langsung: lebih lambat, dan bisa gagal saat layanan sibuk. Anda dapat mengunduhnya nanti di Data peta.",
  "aw.liveOnly": "data peta dibaca langsung",
  "aw.outline": "Garis luar area proyek",
  "aw.prefsIntro":
    "Poligon yang digambar di sekitar proyek. Data peta hanya diunduh di dalamnya, dengan tingkat detail tiap poligon.",
  "aw.dataFrom": "Data peta per {date}",
  "aw.noData": "Data peta belum diunduh",
  "aw.editArea": "Edit area",
  "aw.drawArea": "Gambar area",
  "aw.refresh": "Perbarui data peta",
  "aw.refreshHelp":
    "Perbarui mengunduh data OpenStreetMap terkini untuk area yang sama; sampai saat itu rencana mempertahankan tanggal datanya.",
  "aw.none": "Belum ada area proyek. Gambar satu agar alat-alat memiliki data peta.",
  "aw.saved": "Area disimpan.",
  "aw.data.noArea": "Gambar dulu area proyek di Preferensi proyek: impor mencakupnya.",
  "aw.data.area": "Area proyek: {names}. Impor hanya mencakup poligon ini, {area} km².",
  "aw.pop.none": "Belum ada area proyek. Gambar di Preferensi proyek.",
  "aw.pop.box": "Poligon area proyek: {km2} km². Impor hanya mencakup poligon ini.",
  "aw.tiles.other": "{count} petak peta",
  "aw.count.other": "{count} poligon",
  "aw.out.title": "Unduh data peta di luar area proyek?",
  "aw.out.note": "Wilayah {name} melewati batas area proyek. Bagian luarnya memerlukan data peta baru.",
  "aw.out.part": "Bagian luar",
  "aw.out.km2": "sekitar {km2} km²",
  "aw.out.detail": "Tingkat detail bagian luar",
  "aw.out.overLimit":
    "Dengan wilayah ini, area proyek memuat lebih banyak data peta daripada {mb} MB yang boleh dimiliki satu proyek. Pilih hanya jalan utama dan rel kereta, atau perkecil area di Preferensi proyek.",
  "aw.out.adds":
    "Unduhan menambahkan wilayah ini ke area proyek sebagai poligon baru, yang dapat Anda sunting nanti di jendela area.",
  "aw.out.keep": "Simpan wilayah, tanpa unduhan",
  "aw.out.download": "Unduh {mb} MB",
  "aw.out.downloading": "Mengunduh…",
  "aw.data.regions": "Wilayah Geofabrik",
  "aw.data.regionsHelp":
    "Satu unduhan untuk setiap negara yang dicapai poligon, masing-masing dipotong sesuai poligon.",
  "aw.outside.streetLine": "Jalur {name} keluar dari area proyek, tempat tidak ada data peta.",
  "aw.outside.pluginLine": "Jalur {name} keluar dari area proyek, tempat tidak ada data peta.",
  "aw.outside.railway": "Jalur kereta keluar dari area proyek, tempat tidak ada data peta.",
  "aw.outside.depot": "Depo {name} keluar dari area proyek, tempat tidak ada data peta.",
  "aw.outside.cargoBike": "Rute sepeda kargo keluar dari area proyek, tempat tidak ada data peta.",
  "aw.outside.fix": "Perluas area di Preferensi proyek, Area proyek.",
} satisfies AreaMessages;
