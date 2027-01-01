# Gurat • Satu kanvas 3D, empat Studio

Draf untuk persetujuan • 1 Januari 2027

## Tujuan dan batas

Artis menggambar di ruang XYZ, membuat ilustrasi datar pada bidang di ruang itu, mengedit garis dan warna dari berbagai sudut, kemudian menyusun karya menjadi komik. Draw, Vector dan Pixel berbagi satu scene Three.js. Comic menyediakan halaman publikasi yang merujuk scene itu. Pemodelan 3D, rig otomatis, editor foto terpisah dan penyalinan antarmuka Affinity berada di luar lingkup. Fitur Gurat lama tetap tersedia.

## Approaches

A memperbesar GuratEngine. Implementasi awal cepat tetapi interaksi alat dan riwayat semakin terikat. B membangun ulang engine. Desain lebih bebas dengan biaya migrasi dan risiko regresi tinggi. Pengguna memilih C, Modular Hybrid Engine. Investasi awal berupa batas modul memungkinkan tiap Studio berkembang di atas data, renderer dan layanan yang sama.

## Alur dan fondasi

Usulan teknis berikut menjadi dasar perencanaan jika disetujui. Proyek lama dibuka di Draw. Pemilih Studio mengganti toolbar dan pengaturan alat. Brush, layer, seleksi yang kompatibel dan kamera dipertahankan. Focus Plane menyimpan kamera lalu memandang bidang aktif secara ortografis. Keluar mengembalikan kamera. Orbit tetap tersedia. Comic menyimpan posisi halaman dan zoom secara lokal.

GuratEngine mengatur satu pemilik input aktif. Modul mendaftarkan alat, shortcut lokal, pratinjau, commit dan cancel. Saat berganti Studio selesaikan goresan valid, batalkan pratinjau kosong, dan tawarkan selesai atau batal untuk path terbuka yang masih diedit. Escape membatalkan gestur. UniversalInputManager menangani tekanan, tilt, palm rejection dan navigasi. Toolbar dapat disesuaikan, mendukung sentuh, keyboard dan mode kidal. Preferensi tampilan per pengguna.

## Vector

Pen dan Pencil menghasilkan path dengan ID stabil, titik dan handle Bézier lokal XYZ, status tertutup, profil lebar dan referensi gaya brush. Plane mengunci kedalaman pada bidang. Spatial menempatkan titik pada permukaan guide atau bidang sejajar kamera melalui titik terakhir, dimulai dari pivot. Gizmo sumbu dan orbit memungkinkan koreksi kedalaman. Node mengatur sudut atau kurva halus. Move dan Point Transform memakai pivot yang dapat dipilih.

Path Brush memakai brush bawaan, kustom atau impor. Sampling adaptif menghasilkan StrokeData untuk renderer. Path tetap sumber asli. Konversi stroke lama ke path bersifat eksplisit, dapat di-undo dan mempertahankan sampel asli. Stroke Width, Corner, Knife, gradient, transparency, Style Picker, teks sepanjang jalur dan pengukuran panjang bekerja pada jalur. Shape menyediakan bentuk dasar, poligon, bintang dan bentuk parametrik. Contour, Shape Builder, crop dan Vector Fill memakai bidang bersama. Tolak operasi ambigu pada jalur berbeda bidang dan tawarkan proyeksi salinan dengan pratinjau.

## Pixel

Usulan awal untuk celah di antara goresan adalah hanya mengecat permukaan yang terkena. Pada bidang gambar, area transparan tetap dapat dicat. Untuk menambah garis di ruang kosong gunakan Draw.

Smudge, Blur, Healing, Clone, Paint Mixer dan Eraser wajib bekerja pada stroke Draw lama maupun baru, path Vector dan bidang gambar. Surface menjadi default, menguji kedalaman per sampel terhadap bagian terlihat. Volume menggunakan radius dunia dengan pusat pada titik kena. Selected membatasi kedua cara ke seleksi. Hormati layer tersembunyi, terkunci, alpha lock dan mask.

Simpan warna dan mask alfa dalam petak jarang per objek. Bidang memakai koordinat lokal, stroke memakai posisi sepanjang jalur dan koordinat melintang atau keliling. Simpan jangkar segmen agar cat ikut berubah saat node digeser. Knife membagi peta mengikuti segmen. Operasi yang mengganti topologi memerlukan pratinjau pemetaan ulang dan opsi membatalkan. Gunakan indeks segitiga dan koordinat barycentric untuk menghubungkan sentuhan dengan permukaan. Uji khusus sambungan tube, ribbon, dab dan bristle.

Smudge menyeret sampel sebelumnya, Blur merata-ratakan tetangga, Healing mencocokkan sampel dengan warna sekitar, Clone memakai titik sumber eksplisit, Mixer membawa campuran antarstroke dan Eraser mengubah mask. Simpan hasil sebagai lapisan koreksi dengan intensitas dan reset, sebelum pencahayaan. Ubah hanya petak tersentuh. Perluasan berikutnya meliputi Dodge/Burn, Sharpen, Sponge, Color Replacement dan Selection Brush.

## Comic dan variasi

Usulan awal untuk animasi adalah menyimpan frame saat panel dibuat. Frame dapat diganti per panel. Menggeser timeline kerja tidak mengubah frame panel.

Chapter berisi halaman berurutan atau strip Webtoon. Atur ukuran, DPI, margin, bleed dan arah baca. Panel berbentuk kotak, miring atau poligon dapat dibelah dan dipotong. Simpan kamera, framing, urutan dan ID variasi per panel. Gunakan kamera StoryboardManager sebagai sumber awal yang disalin. Perubahan kamera kerja tidak menggeser panel. Klik ganda membuka sudut panel dan kembali mengembalikan halaman.

Live merender ulang saat sumber terkait berubah. Frozen menyimpan gambar resolusi ekspor. Independent menyalin objek sumber beserta dependensinya ke variasi terpisah dengan ID baru. Variasi biasa menyimpan perubahan terhadap scene dasar per ID untuk transformasi grup, visibilitas, stroke tambahan atau pengganti, material, efek dan lingkungan. Pose serta ekspresi dibuat artis dengan mengubah grup atau goresan. Tampilkan target edit dasar atau variasi dengan jelas. Perubahan dasar diwarisi kecuali properti yang ditimpa. Saat sumber dihapus, simpan pratinjau terakhir dan tawarkan tautkan ulang atau bekukan. Tandai sumber hilang sebelum ekspor.

Teks horizontal dan vertikal, balon dengan ekor, frame gambar, SFX, screentone dan speed lines menjadi objek halaman terpisah. Ekspor PDF multipage, PNG/JPEG per halaman dan potongan Webtoon sesuai ukuran pilihan. Render bergiliran pada resolusi tujuan dengan cache pratinjau terbatas. Halaman menyimpan posisi elemen terlepas dari resolusi layar.

## Penyimpanan, riwayat dan kolaborasi

GuratSerializer memberi versi baru pada proyek dengan koleksi path, koreksi, variasi, halaman dan aset terdeduplikasi. Koleksi kosong untuk data lama. Validasi referensi dan ukuran sebelum mengganti dokumen. Simpan aset dahulu lalu manifest secara atomik, pertahankan versi sebelumnya saat gagal. Simpan lokal untuk penggunaan offline. Ekspor datar merender tampilan akhir, format Gurat mempertahankan struktur edit.

Satu gestur menjadi satu transaksi CommandHistory lintas Studio. Undo lokal hanya membalik perubahan sendiri dengan pemeriksaan revisi. CollabClient dan Worker memvalidasi peran, versi protokol, ID operasi dan revisi objek atau petak. Relay preview sementara, commit berurutan oleh server, deduplikasi saat reconnect. Konflik pada revisi sama mempertahankan salinan lokal untuk diterapkan ulang setelah sinkronisasi. Kirim aset besar lewat penyimpanan privat berbatas akses room, snapshot memuat referensi. Viewer hanya membaca. Klien lama yang tidak memahami dokumen harus memperbarui sebelum mengedit.

## Urutan dan kriteria penerimaan

1. Fondasi dan Draw. Buka proyek lama, uji Focus Plane, pindah alat, simpan dan buka ulang tanpa kehilangan stroke atau mengubah kamera secara tak terduga.
2. Vector. Buat kurva melintasi beberapa kedalaman, orbit, geser node dan ubah brush. Uji fill sebidang dan penolakan lintas bidang.
3. Pixel. Uji enam alat pada stroke lama dan path baru. Bandingkan dua garis bertumpuk dari depan dan belakang. Verifikasi mask, perubahan node, reset dan undo.
4. Comic. Buat tiga panel dari satu scene, ubah sumber dan periksa Live, Frozen serta hasil cetak. Tambahkan Independent bersama tahap variasi.
5. Variasi. Dua pose berbeda mewarisi latar yang sama. Edit satu pose, hapus sumber, undo dan uji pemulihan tautan.
6. Uji terpadu desktop dan tablet. Setiap tahap sudah mencakup persistensi dan kolaborasi dua editor serta viewer. Uji reconnect, konflik, proyek offline, tekanan stylus dan ekspor halaman besar. Ukur waktu frame dan memori terhadap Draw awal sebelum menetapkan batas perangkat.

Tim implementasi memilih pustaka geometri, ukuran petak, strategi cache, batas resolusi dan pemetaan shortcut setelah pengukuran. Risiko pertama yang perlu divalidasi adalah kestabilan cat ketika geometri stroke berubah. Lakukan uji teknis ini sebelum memperluas seluruh alat.
