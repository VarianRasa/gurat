export const studio = 'https://gurat.pages.dev';

export const guides = [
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
      'Gunakan Camera Gizmo untuk menuju tampilan depan, samping, atau atas. Orbit mengubah sudut pandang pada sketsa.',
      'Pilih bidang gambar yang sesuai. Aktifkan Depth Lock saat ingin menjaga beberapa goresan pada kedalaman yang sama.',
      'Gunakan Smart 3D Snap untuk membantu menyelaraskan goresan dengan bentuk yang sudah ada. Periksa hasilnya dari sudut lain.',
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
    intro: 'Pilih format sesuai tujuan, dari arsip proyek sampai pertukaran aset dengan aplikasi 3D.',
    steps: [
      'Simpan file .gurat untuk mengedit ulang proyek di Gurat.',
      'Untuk aset 3D, pilih GLB agar model dan material berada di satu file. Untuk OBJ, simpan file OBJ dan MTL di folder yang sama.',
      'Untuk berbagi di Gurat, masuk ke akun, buka Community Hub dari Studio, lalu gunakan alur publikasi karya atau brush.',
    ],
  },
  {
    id: 'kolaborasi', title: 'Kolaborasi langsung',
    intro: 'Gunakan ruang kolaborasi untuk mengerjakan kanvas bersama.',
    steps: [
      'Masuk ke akun Gurat, buka Live Collaboration, lalu pilih Start Live Session. Bagikan tautan atau kode ruang. Tamu tanpa akun dapat melihat sesi. Untuk menggambar bersama, peserta perlu masuk.',
      'Gunakan panel People untuk melihat peserta serta panel Chat atau Voice untuk mendiskusikan perubahan.',
      'Simpan salinan proyek saat sesi selesai agar hasilnya bisa kamu buka lagi secara mandiri.',
    ],
  },
];
