export const studio = 'https://gurat.pages.dev';

export interface GuideTopic {
  id: string;
  title: string;
  intro: string;
  steps: string[];
  shortcuts?: Array<{ control: string; action: string }>;
}

export const guides: GuideTopic[] = [
  {
    id: 'mulai', title: 'Mulai menggambar',
    intro: 'Buat sketsa pertama dan lihat bagaimana satu goresan berubah saat kamu memutar kamera.',
    steps: [
      'Buka Gurat Studio dan pilih brush dari toolbar. Coba satu warna dengan ukuran sedang agar goresan mudah dilihat.',
      'Buat goresan di kanvas. Gunakan kontrol Orbit untuk melihatnya dari sisi lain dan sesuaikan zoom sebelum melanjutkan.',
      'Tambahkan goresan dari sudut berbeda. Periksa siluet dari jauh sebelum mengerjakan detail.',
    ],
  },
  {
    id: 'ruang', title: 'Kamera, bidang & kedalaman',
    intro: 'Atur dari mana kamu melihat dan di bidang mana goresan dibuat.',
    steps: [
      'Gunakan Camera Gizmo untuk menuju tampilan depan, samping, atau atas. Seret klik kanan atau tahan Space lalu seret untuk Orbit.',
      'Pilih bidang gambar yang sesuai. Tekan K untuk mengaktifkan Depth Lock saat ingin menjaga beberapa goresan pada kedalaman yang sama, atau Shift + K untuk mengambil kedalaman dari goresan yang ada.',
      'Tekan J untuk mengaktifkan Smart 3D Snap agar ujung dan jalur goresan baru menyatu presisi dengan bentuk yang sudah ada.',
    ],
  },
  {
    id: 'brush', title: 'Brush & bentuk',
    intro: 'Ubah karakter goresan melalui brush, warna, dan pengaturan bentuk.',
    steps: [
      'Buka pilihan brush, pilih preset, lalu atur ukuran dan warna. Uji pengaturan baru di area kosong kanvas.',
      'Buka Custom Brush Studio untuk mengedit karakter brush. Simpan hasilnya sebagai preset untuk digunakan kembali.',
      'Jelajahi tab Brush di Komunitas untuk menemukan preset kreator lain. Preset yang diimpor bisa langsung dicoba di Studio.',
    ],
  },
  {
    id: 'proyek', title: 'Kanvas, layer & proyek',
    intro: 'Jaga sketsa rapi saat kamu beralih dari eksplorasi bentuk ke pengerjaan detail.',
    steps: [
      'Pisahkan goresan konstruksi dan detail dengan layer. Gunakan visibilitas layer untuk memeriksa bagian yang sedang dikerjakan.',
      'Buka Canvases, pilih New Canvas lalu 3-Depth Stack. Pilih Background, Midground, atau Foreground. Seret dengan tombol kanan mouse untuk melihat jarak antarbidang.',
      'Buka Projects untuk menemukan dan mengelola proyek. Ekspor salinan .gurat agar proyek bisa dibuka lagi di Studio.',
    ],
  },
  {
    id: 'ekspor', title: 'Ekspor & berbagi',
    intro: 'Pilih format sesuai tujuan, dari gambar resolusi tinggi sampai aset 3D dan video turntable.',
    steps: [
      'Simpan file .gurat untuk mengedit ulang proyek lengkap di Gurat Studio.',
      'Untuk gambar dan alur kerja 2D, ekspor PNG atau JPEG (skala 1x, 2x, atau 4x, dengan opsi latar transparan), SVG, ORA (OpenRaster), atau Storyboard PDF.',
      'Untuk aset 3D dan video, pilih GLB (model dan material dalam satu file), OBJ dengan MTL, video MP4/WebM, atau PNG Sequence.',
      'Untuk berbagi di Gurat, masuk ke akun, buka Community Hub dari Studio, lalu gunakan alur publikasi karya atau brush.',
    ],
  },
  {
    id: 'kolaborasi', title: 'Kolaborasi langsung',
    intro: 'Gunakan ruang kolaborasi untuk mengerjakan kanvas bersama secara real-time.',
    steps: [
      'Masuk ke akun Gurat, buka Live Collaboration, lalu pilih Start Live Session. Bagikan tautan atau kode ruang. Tamu tanpa akun dapat melihat sesi, sedangkan peserta yang ingin menggambar bersama perlu masuk.',
      'Pindahkan panel kolaborasi ke posisi nyaman di kanvas (klik ganda pegangan atas untuk mengunci posisi), lalu gunakan tab People, Chat, atau Voice untuk berkoordinasi.',
      'Simpan salinan proyek saat sesi selesai agar hasilnya bisa kamu buka lagi secara mandiri.',
    ],
  },
  {
    id: 'sentuh', title: 'Sentuh, stylus & pintasan',
    intro: 'Gurat Studio mendukung tablet sentuh, stylus dengan Palm Rejection, dan pintasan papan ketik.',
    steps: [
      'Saat memakai stylus, arahkan ujung pena di atas goresan untuk melihat pratinjau titik Smart 3D Snap sebelum menyentuh layar.',
      'Aktifkan mode khusus stylus di Settings agar sentuhan telapak tangan terblokir otomatis dan seret satu jari berubah menjadi kontrol Orbit.',
      'Gunakan pintasan papan ketik dan gestur di bawah ini untuk mempercepat alur sketsa tanpa membuka menu.',
    ],
    shortcuts: [
      { control: 'J', action: 'Aktif atau nonaktifkan Smart 3D Snap' },
      { control: 'K / Shift + K', action: 'Kunci kedalaman 3D atau ambil kedalaman dari goresan' },
      { control: 'Ctrl + Z / Ctrl + Shift + Z', action: 'Urungkan atau ulangi goresan di papan ketik' },
      { control: 'Ketuk 2 jari / 3 jari', action: 'Urungkan (Undo) atau ulangi (Redo) di layar sentuh' },
      { control: 'Seret 1 jari (mode stylus)', action: 'Putar kamera Orbit 3D sambil menggambar dengan pena' },
      { control: 'Klik kanan / Space + seret', action: 'Putar kamera Orbit 3D dengan mouse' },
    ],
  },
];

export interface StudioRelease {
  version: string;
  releasedAt: string;
  title: string;
  items: string[];
}

export const releases: StudioRelease[] = [
  {
    version: '2.5.0',
    releasedAt: '1 Jan 2027',
    title: 'Panel kolaborasi melayang & sinkronisasi 60Hz',
    items: [
      'Notifikasi pembaruan langsung saat Studio merilis versi baru, lengkap dengan penyimpanan lokal otomatis sebelum muat ulang.',
      'Panel kolaborasi dapat digeser bebas di kanvas dan dikunci posisinya dengan klik ganda pada pegangan atas.',
      'Sinkronisasi goresan 60Hz dengan pratinjau bentuk langsung dan kursor 3D real-time.',
    ],
  },
  {
    version: '2.4.0',
    releasedAt: '1 Jan 2027',
    title: 'Smart 3D Snap, Depth Lock & identitas maskot',
    items: [
      'Smart 3D Snap (J) dan Depth Lock (K) yang konsisten di segala sudut kamera dan zoom untuk sentuh, stylus, maupun mouse.',
      'Ikon adaptif lintas platform dan pilihan gaya latar logo di pengaturan Appearance.',
      'Peningkatan stabilitas ruang kolaborasi WebSocket dan izin mikrofon Voice Chat.',
    ],
  },
  {
    version: '2.3.0',
    releasedAt: '31 Des 2026',
    title: 'Kustomisasi tampilan, panduan sentuh & ekspor .gurat',
    items: [
      'Pengaturan Appearance Studio untuk warna aksen, bentuk sudut, kepadatan UI, dan pilihan font.',
      'Referensi gestur Touch dan Stylus langsung di dalam panel Settings.',
      'Ekspor dan impor ulang file .gurat portabel bersama dukungan format lintas aplikasi (ORA, SVG, GLB, OBJ).',
    ],
  },
];
