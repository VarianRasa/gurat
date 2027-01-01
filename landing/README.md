# Gurat Hub

Situs publik Gurat di proyek Cloudflare Pages `gurat-hub`. Studio ada di `gurat.pages.dev`.

Jalankan `npm ci` dari root repositori, `npm ci --prefix landing --legacy-peer-deps` untuk ThreeUI Community yang memakai React dan Three.js dari root, lalu `npm run build --prefix landing`. Untuk menguji halaman dan API lokal, jalankan `wrangler pages dev` dari folder `landing` setelah build.

Deploy dari folder `landing` dengan `npm run deploy` setelah build. Pages Function meneruskan pembacaan katalog publik dan Creator Pass ke Studio tanpa membawa sesi pengguna.
