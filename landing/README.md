# Gurat Hub

Situs publik Gurat di proyek Cloudflare Pages `gurat-hub`. Studio ada di `gurat.pages.dev`.

Jalankan `npm ci` dari root repositori, lalu `npm run build --prefix landing` untuk menghasilkan `landing/dist`. Untuk menguji halaman dan API lokal, jalankan `wrangler pages dev` dari folder `landing` setelah build. `npm run dev --prefix landing` menjalankan Vite untuk pengembangan antarmuka.

Deploy dari folder `landing` dengan `npm run deploy` setelah build. Pages Function meneruskan pembacaan katalog publik dan Creator Pass ke Studio tanpa membawa sesi pengguna.
