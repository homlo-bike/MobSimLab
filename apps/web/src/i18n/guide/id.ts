import type { Guide } from "./types";

/** The guide to the whole app in Indonesian (see `en.ts`). */
export const guideId: Guide = [
  {
    id: "start",
    title: "Memulai",
    body: [
      "MobSimLab memungkinkan Anda merencanakan angkutan umum di peta nyata: gambar jalur bus, trem, metro, dan kereta api, uji apakah jalur itu berjalan tepat waktu, dan perkirakan biaya serta manfaatnya.",
      "**Beranda proyek** mencantumkan proyek yang dapat Anda buka. **Proyek baru** menanyakan nama, area, titik awal (jaringan kosong atau salinan proyek lain), dan moda yang akan Anda gunakan; setelah itu proyek terbuka di **Buat**. Buka menu proyek (tombol ⋯, klik kanan, atau tekan lama di ponsel) untuk mengganti nama, membagikan, mengelola akses, menduplikasi, mengarsipkan, atau menghapusnya, atau memilih **Simpan sebagai berkas .mslab**, yang memuat seluruh proyek sehingga Anda dapat menyimpan salinan atau memindahkannya ke MobSimLab lain.",
      "Pemilik dan editor mengubah proyek; pemberi komentar menambahkan komentar; pemirsa hanya melihat. Peran Anda di setiap proyek tampil pada kartunya.",
    ],
  },
  {
    id: "top-bar",
    title: "Bilah atas",
    body: [
      "**MSL** membawa Anda kembali ke beranda proyek (di ponsel, panah kembali yang melakukannya). Di sebelahnya ada nama proyek: jika Anda boleh mengubah proyek, klik nama untuk mengganti, lalu tekan Enter atau klik di tempat lain untuk menyimpan nama baru, atau Escape untuk membiarkannya seperti semula.",
      "Simbol setelah nama menunjukkan apakah pekerjaan Anda sudah tersimpan. Semuanya disimpan sesaat setelah setiap perubahan; tidak ada tombol Simpan. **Tanda centang hijau** berarti tersimpan, **panah abu-abu** berarti sedang menyimpan, **peringatan kuning** berarti koneksi terputus dan perubahan Anda disimpan di perangkat ini sementara MobSimLab terus mencoba, dan **galat merah** berarti server menolak perubahan: klik untuk mencoba lagi. Arahkan penunjuk ke simbol untuk membaca rinciannya.",
      "Berikutnya tab: **Simulator**, **Buat**, **Skema**, **GIS**, **Tabel**, dan **Preferensi**, ditambah satu tab untuk setiap plugin yang dipakai proyek. Di ponsel, tab ada di bagian bawah layar.",
      "Di kanan ada **Urungkan** dan **Ulangi** (juga ⌘Z atau Ctrl+Z, dan ⌘⇧Z atau Ctrl+Y), **lonceng** berisi pemeriksaan semua moda, dan gambar Anda, yang membuka menu Anda.",
    ],
  },
  {
    id: "menu",
    title: "Menu Anda",
    body: [
      "Klik gambar Anda di kanan atas. Gambar Anda berasal dari proses masuk organisasi Anda (misalnya Authentik); saat Anda menggantinya di sana, MobSimLab menampilkan yang baru dalam satu jam atau pada saat Anda masuk berikutnya. Tanpa gambar, Anda melihat inisial Anda.",
      "**Pengaturan pengguna** menampilkan nama, alamat e-mail, dan peran Anda dari proses masuk, serta bahasa Anda. Tab **Pengaturan aplikasi** di dalamnya memuat tema (terang, gelap, atau mengikuti perangkat), target sentuh yang lebih besar, gerakan berkurang, dan jalur kereta api yang sudah ada di peta. Pengaturan disimpan di akun Anda sehingga ikut ke perangkat lain.",
      "**Agen terhubung** mencantumkan aplikasi AI yang Anda hubungkan. Pemilik dan admin juga melihat **Pengaturan admin**: pengguna, aturan pendaftaran, dan log audit.",
      "**Panduan** membuka teks ini, **Ikuti tur** (di dalam proyek) menunjuk setiap bagian layar secara bergantian, dan **Tentang MobSimLab** memberi versi, lisensi, serta tautan ke kode sumber dan dokumentasi.",
    ],
  },
  {
    id: "map",
    title: "Peta",
    body: [
      "Seret untuk menggeser, gulir atau cubit untuk memperbesar, dan seret dengan klik kanan atau dua jari untuk memutar dan memiringkan. Kotak **pencarian** menemukan kota, jalan, stasiun, atau alamat.",
      "Tombol **Lapisan** mencantumkan setiap lapisan yang dapat ditampilkan peta: rel, stasiun, jalur layanan, halte bus, depo, tata letak jalan, dan wilayah proyek, lapisan alat yang terbuka, lapisan bantu (bangunan di dekat jaringan, jalan yang dipakai jalur layanan) serta citra. Lapisan paling atas digambar di atas: seret lapisan pada gagangnya untuk mengubah urutan, nyalakan atau matikan, dan buka pengaturannya untuk opasitas (dan, untuk citra, mode campuran seperti multiply untuk bayangan relief). Di bawahnya, grup peta dasar bekerja dengan cara yang sama, selalu di bawah lapisan: peta OpenFreeMap (gayanya dipilih di pengaturannya), nama tempat dan jalannya, serta setiap citra udara atau satelit. Nyalakan sebanyak yang Anda perlukan dan urutkan, misalnya citra udara di atas peta dengan nama di paling atas.",
    ],
  },
  {
    id: "street-lines",
    title: "Buat: jalur jalan",
    body: [
      "Di **Buat**, pilih **Jalur jalan** untuk menggambar jalur bus, BRT, bus listrik kabel (trolleybus), dan bus antarkota di jalan. Perbesar sampai tingkat jalan; jalan dimuat sendiri saat Anda menggeser peta.",
      "Pilih moda dan beri nama jalur, lalu klik peta untuk menempatkan halte: rute mengikuti jalan yang boleh dilalui kendaraan, dari halte ke halte. Seret halte untuk memindahkannya. Panel menampilkan panjang jalur, waktu tempuh, selang waktu, jadwal, dan depo, serta mencantumkan masalah apa pun.",
      "**Depo** adalah bagian dari alat jalur jalan: tempatkan depo dan atur area parkir dan bangunannya; jalur memulai dan mengakhiri harinya di sana.",
    ],
  },
  {
    id: "railways",
    title: "Buat: jalur kereta api",
    body: [
      "Pilih **Jalur rel** untuk merancang jalur trem, kereta ringan, metro, komuter, regional, antarkota, dan kecepatan tinggi sesuai skala: stasiun, rel, wesel, dan perlintasan.",
      "Pilih moda lebih dulu: lebar sepur, jarak antarrel, jari-jari lengkung, kelandaian, kecepatan, dan peron berasal darinya. Gambar stasiun, lalu rel di antaranya, dan tambahkan wesel di tempat jalur bertemu. Editor memeriksa gambar terhadap aturan desain moda saat Anda bekerja dan menampilkan ketinggian serta kelandaian di sepanjang rel.",
      "Jalur layanan berjalan di atas rel: beri masing-masing haltenya, kereta, dan selang waktu, lalu **Terbitkan jadwal**. Jalur yang diterbitkan adalah yang dibaca oleh Simulator, Skema, dan Tabel.",
      "Alat lain dari plugin proyek, seperti kereta gantung, kapal feri, atau sepeda kargo, muncul di samping Jalur jalan dan Jalur rel.",
    ],
  },
  {
    id: "simulator",
    title: "Simulator",
    body: [
      "**Uji sistem** menjalankan jalur proyek untuk periode yang Anda pilih (puncak pagi, tengah hari, puncak sore, malam, atau waktu lain) dan memberi tahu apakah jalur kereta muat di rel, apakah kereta dan bus berjalan tepat waktu, apakah keterlambatan kecil mereda, berapa kereta yang dapat diangkut tiap jalur, dan apakah semua orang muat. Tonton pemutaran ulang di peta.",
      "**Waktu perjalanan A → B** merencanakan perjalanan dari pintu ke pintu di jaringan Anda: klik A, lalu B, dan pilih **Berangkat pukul** atau **Tiba sebelum**.",
      "**Simulasi jalan** menjalankan jalur jalan Anda dalam lalu lintas, dengan mobil dan lampu lalu lintas, dari depo dan kembali, di server. **Tahun** menjalankan satu hari tipikal untuk setiap jenis hari dan menjumlahkannya selama tahun atau tanggal yang Anda pilih.",
      "Hasil jalannya disimpan bersama proyek agar orang lain dapat membukanya.",
    ],
  },
  {
    id: "schematic",
    title: "Skema",
    body: [
      "Tab **Skema** menggambar semua jalur proyek sebagai peta transportasi, dengan ruas lurus dan 45° serta stasiun bersama sebagai tempat transit, dan setiap jalur sendiri sebagai peta strip. Halte dari jalur berbeda dengan nama sama yang berdekatan dianggap satu stasiun. Ekspor peta sebagai gambar dan gambar zona tarif di peta jaringan untuk tarif zona.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Jalan**: ketuk sebuah jalan untuk menata sendiri, ruas demi ruas (lajur bus, rel trem, tertutup untuk mobil), di tempat OpenStreetMap salah atau untuk menguji perubahan. Tata Anda dipakai oleh alat jalur dan simulasi jalan. Tampilan yang sama mengukur **jangkauan jalan kaki** di sekitar halte, **jarak antarhalte** di sepanjang setiap jalur, dan **peta kebisingan**.",
      "**Wilayah**: gambar atau impor area dan masukkan apa yang Anda ketahui tentangnya (penduduk, pekerjaan, nilai tanah), yang diutamakan daripada data terbuka. **Zona permintaan** adalah zona model permintaan.",
      "**Penduduk** mengimpor WorldPop atau GHSL, atau berkas Anda sendiri, dan memilih lapisan yang dipakai proyek. **Data peta** menyimpan salinan OpenStreetMap dan ketinggian medan bersama proyek, sehingga alat lebih cepat dan semua orang melihat data yang sama.",
    ],
  },
  {
    id: "tables",
    title: "Tabel",
    body: [
      "Tab **Tabel** dibuka dengan ringkasan jaringan, kuantitas infrastruktur, serta layanan dan armada. Lalu ada **tabel biaya** (biaya konstruksi dan operasi tahunan, rendah, sedang, dan tinggi), **tabel manfaat** (jumlah penumpang, PDB, nilai tanah, penerimaan pajak, dan akses ke pekerjaan dan layanan), **model permintaan**, **pendapatan tarif**, dan **penilaian**, yang menimbang biaya terhadap manfaat tahun demi tahun, dengan uji sensitivitas dan analisis multikriteria.",
      "Angka-angkanya adalah perkiraan terukur untuk menempatkan proyek dalam perspektif, bukan anggaran atau ramalan. Setiap nilai di baliknya dapat diubah untuk proyek, dengan sumbernya ditampilkan di sebelahnya.",
    ],
  },
  {
    id: "preferences",
    title: "Preferensi",
    body: [
      "Tab **Preferensi** berisi hal yang berlaku untuk seluruh proyek: deskripsi dan areanya, mata uang, waktu tempuh dalam lalu lintas, aturan desain per moda, kendaraan (kendaraan katalog yang dipakai proyek, kendaraan Anda sendiri, dan armada), kalender dan tahun, nilai model permintaan, dan plugin yang dipakai proyek. Perubahan di sana berlaku di mana pun nilai itu dipakai; **Gunakan nilai pustaka** mengembalikan satu nilai.",
    ],
  },
  {
    id: "checks",
    title: "Pemeriksaan dan komentar",
    body: [
      "**Lonceng** mencantumkan pemeriksaan semua moda, galat lebih dulu, bersama jalur, jalur kereta, dan depo yang dimaksud. Pilih satu untuk menuju ke sana.",
      "Pemberi komentar, editor, dan pemilik dapat meninggalkan komentar di peta dan pada gambar; lonceng juga memberi tahu Anda tentang komentar baru di proyek Anda.",
    ],
  },
  {
    id: "agents",
    title: "Agen AI",
    body: [
      "Hubungkan Claude atau aplikasi lain yang berbicara Model Context Protocol (MCP) dari **Agen terhubung** di menu Anda, lalu minta agar membangun skenario halte dan jalur, memeriksanya dengan aturan berjalan kaki, memperbaikinya, dan membandingkannya. Agen memakai akun AI Anda sendiri; MobSimLab tidak pernah menjalankan atau membayar model AI. Anda dapat melihat apa yang dilakukan agen dan memutuskan sambungannya kapan saja.",
    ],
  },
  {
    id: "more",
    title: "Bantuan lainnya",
    body: [
      "Dokumentasi lengkap, dengan setiap nilai dan metode, ditautkan dari **Tentang MobSimLab** di menu Anda. Jika ada yang tidak berfungsi seperti dijelaskan, **Laporkan masalah** juga ada di sana.",
    ],
  },
];
