# Gurat AI Studio & Global MCP: Dokumen Desain

Tanggal: 2 Januari 2027
Status: Draf untuk Tinjauan Builder & Persetujuan Pengguna
Pendekatan Terpilih: Pendekatan 1 (Unified Studio Command Kernel + Remote Cloud MCP OAuth 2.1 + Durable Object Live Bridge + CLI Global Installer)

---

## 1. Maksud dan Alasan (Intent & Why)

Pengguna Gurat ingin membuat karya gambar 3D maupun 2D dengan bantuan AI yang **benar-benar memakai komponen dan fitur asli Gurat** (brush, paint/pixel, fill, vector, canvas plane, layer, 3D guide, volume parametrik, pencahayaan, kamera, animasi, komik, dan export), bukan sekadar menempel gambar PNG datar hasil generator eksternal. Semua objek yang dibuat AI harus tetap berupa elemen native Gurat yang bisa diedit, di-undo, dan dilanjutkan langsung oleh manusia.

Kemampuan ini harus bisa dipakai lewat **dua pintu yang berbagi otak alat yang sama**:
1. **Gurat AI bawaan di dalam aplikasi web**, yang **100% gratis** dipakai siapa saja tanpa wajib membayar, sekaligus mendukung BYOK (API key sendiri), login OAuth penyedia terbuka (seperti OpenRouter OAuth PKCE), dan model lokal (Ollama/LM Studio).
2. **Global MCP Server milik Gurat**, yang bisa dipasang secara global ke AI agent eksternal seperti **Claude Code, Codex, Antigravity, OpenCode, Droid CLI**, dan agent kompatibel MCP lainnya lewat **OAuth 2.1** atau **API Key Gurat**. Saat tab Gurat sedang terbuka di browser, perintah agent langsung menggambar secara **live** di kanvas (lengkap dengan kemampuan mengambil screenshot viewport untuk inspeksi visual). Saat tab Gurat tertutup, agent otomatis mengerjakan **project cloud** milik pengguna di D1+R2.

---

## 2. Tujuan, Non-Tujuan, dan Anti-Tujuan

### Tujuan (Goals)
- **Eksekusi Native Penuh:** AI mampu mengoperasikan seluruh area fungsional `GuratEngine` dan skema dokumen `GuratProject` v5 (Draw, Vector, Pixel, Comic, 3D Guides, Volumes, Assets, Measurement, Environment & Lights, Camera & Bookmarks, Timeline Animation, Storyboard, Export, Cloud Projects).
- **Kualitas Gambar 3D/2D Iteratif:** AI bisa menggambar dalam batch terstruktur (1 langkah undo per giliran AI) lalu memanggil `capture_viewport` (saat live) untuk melihat hasil render WebGL dan menyempurnakan proporsi, kedalaman, brush, serta pencahayaan.
- **Gratis $0 di Cloudflare Free & Benar-Benar Bisa Dipakai:** Berjalan aman di paket **Cloudflare Pages Free + Workers Free ($0)** tanpa merusak fitur eksisting. Pengguna baru maupun tamu tetap bisa mencoba AI bawaan Gurat secara gratis lewat kuota harian Cloudflare Workers AI (dilindungi pemutus kuota global harian di D1), atau tanpa batas lewat BYOK, OpenRouter OAuth PKCE, Ollama/LM Studio lokal, maupun asisten prosedural offline.
- **MCP Global untuk Semua Agent:** Utamakan **Remote MCP URL langsung (`<origin>/api/mcp`)** dengan OAuth 2.1 untuk agent modern (tanpa butuh paket npm). Untuk instalasi otomatis lintas agent (Claude Code, Codex, Antigravity, OpenCode, Droid CLI) dan fallback `stdio`, sediakan paket CLI mandiri `packages/gurat-mcp` yang didistribusikan dari repo / GitHub terlebih dahulu (tanpa hardcode paket npm publik yang belum dipublish).
- **Dual-Mode Otomatis (Live & Cloud):** Otomatis mendeteksi tab Gurat aktif milik pengguna melalui Durable Object Live Bridge (dengan koneksi hemat/lazy agar tidak memboroskan kuota DO gratis); jika tidak ada tab aktif (atau agent memilih `projectId` tertutup), langsung memodifikasi Cloud Project di D1+R2 secara aman.
- **Siap Multi-Bahasa (`src/i18n/`):** Seluruh UI baru dibangun dengan lapisan terjemahan ringan sejak awal (mulai dengan Bahasa Inggris `en` default agar selaras dengan Studio eksisting + Bahasa Indonesia `id`, siap diperluas ke seluruh app Gurat dan bahasa lainnya).
- **Siap Ekspansi AI 3D Berbayar (Masa Depan):** Arsitektur registry provider dibuat modular agar nanti ketika Gurat memiliki model spesialis 3D berbayar sendiri, jalurnya tinggal disambungkan ke Stripe dan Midtrans yang sudah ada di Gurat tanpa merombak inti sistem.

### Non-Tujuan (Non-Goals)
- Tidak membangun atau melatih model AI 3D komersial/berbayar pada tahap ini, dan **tidak** menampilkan tombol pembayaran, halaman pricing, atau paywall palsu di UI sebelum model spesialis 3D benar-benar ada.
- Tidak mencoba membajak atau memalsukan token OAuth internal milik vendor eksternal (seperti sesi login pribadi Claude Code, Codex, atau Antigravity) dari dalam browser Gurat; akses langganan agent tersebut dilayani melalui jalur resmi MCP OAuth/API key ke Gurat.
- Tidak mengganti atau menghapus fitur `AiImageTo3DModal` yang sudah ada (justru dapat dipanggil/dirujuk sebagai kemampuan pelengkap).
- Tidak membangun renderer WebGL headless di Cloudflare Workers (keterbatasan runtime Workers); fungsi yang butuh WebGL (screenshot viewport, export GLB/raster WebGL) hanya jalan saat live tab aktif dan melaporkan status jujur saat mode cloud headless.

### Anti-Tujuan (Anti-Goals, kegagalan walau kode berjalan)
- AI hanya menempel gambar raster datar alih-alih memakai stroke, brush, fill, vector, pixel layer, guide, dan lampu native Gurat.
- Setiap 1 garis AI menghabiskan 1 giliran LLM terpisah atau 1 langkah undo terpisah sehingga menggambar 1 objek butuh 50 klik Undo dan sangat lambat.
- Kontrol UI placebo, indikator status palsu, atau AI memalsukan keberhasilan saat sebenarnya gagal atau tidak terhubung ke tab browser.
- Konfigurasi installer `gurat-mcp` menimpa atau merusak konfigurasi MCP server lain yang sudah dipasang pengguna di Claude Code, Codex, Antigravity, OpenCode, atau Droid CLI.
- Kebocoran API key BYOK milik pengguna ke log server atau database D1.

---

## 3. Batasan Sistem & Lingkungan (Constraints)

- **Stack Produksi Eksisting & Batasan Cloudflare Free ($0):**
  - Frontend: React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand 5, Three.js (`src/engine/core/GuratEngine.ts`), Vitest 5.
  - Backend Utama: Cloudflare Pages Functions (`functions/api/`) pada **paket Cloudflare Free**, zero external npm dependency di `functions/` agar strict `tsc --noEmit` lulus, D1 (`DB`), R2 (`ASSETS_BUCKET`), Auth cookie (`gurat_session`), Stripe & Midtrans, Google & GitHub OAuth.
  - Worker Real-time: Cloudflare Workers + Durable Objects SQLite + Hibernation WebSockets di `workers/collab` (`COLLAB_WORKER_URL`, `COLLAB_TOKEN_SECRET`).
  - **Pengaman Khusus Cloudflare Free ($0):**
    - *Workers AI Free Tier (10.000 Neurons/hari):* Pasang **global daily budget counter / circuit breaker di D1** (selain rate limit per user/IP) serta pengiriman definisi tool ringkas (skema inti dimuat dulu atau deskripsi padat) agar pemakaian harian tetap terjaga dan tidak mengganggu fitur studio lain jika kuota harian habis.
    - *Batas CPU Pages Functions Free (10 ms CPU / request):* Waktu tunggu jaringan (AI/R2/DO) tidak dihitung CPU, tetapi `JSON.parse`/`JSON.stringify` sinkron dihitung. Oleh karena itu, mutasi **Cloud Headless** di `/api/mcp` membatasi ukuran proyek headless di server pada batas aman yang dapat dikonfigurasi (default **4 MB**, meski `MAX_CLOUD_PROJECT_BYTES` penyimpanan tetap 15 MB). Jika proyek cloud melebihi batas headless tersebut, MCP mengembalikan kode jelas `PROJECT_TOO_LARGE_FOR_HEADLESS` dengan arahan membuka proyek di tab browser Gurat (mode Live berjalan di CPU perangkat pengguna, 0 ms CPU Cloudflare).
    - *Kuota Durable Objects Free:* Koneksi WebSocket **Live AI Bridge bersifat lazy** (tidak otomatis menyambung untuk setiap pengguna login biasa). Tab browser hanya membuka koneksi Live Bridge jika pengguna (a) memiliki minimal 1 grant OAuth MCP atau API key MCP aktif, atau (b) menyalakan toggle Live AI Bridge secara manual.
- **Keamanan, CSP (`public/_headers`) & Privasi:**
  - Semua endpoint mutasi cookie-auth tetap wajib melewati CSRF origin check (`validateCsrfOrigin`). Endpoint Bearer OAuth / API Key (`/api/mcp`, `/api/oauth/token`) tidak memakai cookie sesi sehingga kebal CSRF browser.
  - Token OAuth access/refresh dan Personal API Key (`grt_pat_...`) hanya disimpan dalam bentuk **SHA-256 hash** di D1 (plaintext hanya muncul sekali saat penerbitan).
  - *Keputusan Arsitek (Rekonsiliasi CSP & `/api/ai/proxy`):* Agar CSP di [public/_headers](file:///E:/BIGprojek/gurat/public/_headers) tetap ketat tanpa membuka wildcard `https:` yang melemahkan proteksi auth/pembayaran:
    1. `connect-src` di `public/_headers` diperluas secara **eksplisit hanya ke daftar vendor AI terkurasi** (`https://openrouter.ai`, `https://api.openai.com`, `https://generativelanguage.googleapis.com`, `https://api.groq.com`, `https://api.deepseek.com`, `https://api.together.xyz`) ditambah loopback lokal untuk model lokal (`http://localhost:11434`, `http://127.0.0.1:11434`, `http://localhost:1234`, `http://127.0.0.1:1234`).
    2. Provider yang memblokir CORS browser (seperti `https://api.anthropic.com`) serta endpoint OpenAI-compatible kustom (publik HTTPS) milik pengguna dilewatkan melalui relay **stateless** `POST /api/ai/proxy` yang menerapkan validasi anti-SSRF ketat mengikuti pola [functions/api/brushes/fetch-url.ts](file:///E:/BIGprojek/gurat/functions/api/brushes/fetch-url.ts) (HTTPS wajib, blokir IP privat/RFC1918/loopback/link-local/metadata cloud, tanpa redirect bebas, wajib CSRF check, tanpa penyimpanan maupun logging API key).
  - API key BYOK pengguna disimpan lokal di browser pengguna (default `sessionStorage`, atau opt-in `localStorage` dengan keterangan eksplisit).
- **Desain UI & Antislop (Mode DURING Aktif):**
  - Wajib mematuhi [DESIGN.md](file:///E:/BIGprojek/gurat/DESIGN.md) (`--studio-*` semantic tokens di light & dark mode, canvas first, min touch target 40px/44px, Left-Handed Mode, kompatibel dengan `AppearanceSettings`).
  - Wajib lulus Delivery Gate Antislop (lihat Bagian 6).

---

## 4. Pendekatan yang Dipertimbangkan (Approaches)

1. **Pendekatan 1: Unified Studio Command Kernel + Remote Cloud MCP (OAuth 2.1) + Durable Object Live Bridge + CLI Global Installer *(Dipilih Pengguna)***
   - Satu katalog tool studio bersama untuk AI bawaan dan MCP.
   - Remote MCP (Streamable HTTP + OAuth 2.1 PKCE + API Key) di Cloudflare Pages Functions yang memanggil `GuratAgentBridge` Durable Object di `workers/collab` untuk eksekusi live di browser, dan otomatis fallback ke `HeadlessProjectExecutor` pada Cloud Project D1+R2 jika tidak ada tab aktif.
   - Paket CLI `packages/gurat-mcp` untuk instalasi global lintas agent + fallback bridge `stdio`.
   - *Alasan dipilih:* Satu-satunya pendekatan yang mendukung screenshot viewport live (inspeksi visual WebGL), aman di HTTPS `gurat.pages.dev` maupun tablet tanpa kendala `ws://localhost`, otomatis pindah ke cloud saat browser tertutup, dan mengikuti standar OAuth MCP resmi untuk semua agent.

2. **Pendekatan 2: Local-First MCP (`stdio` CLI + Localhost WebSocket) + Cloud REST Fallback**
   - MCP server hidup lokal di mesin user (`ws://127.0.0.1`) lalu fallback ke REST `/api/projects`.
   - *Alasan ditolak:* Browser modern pada origin HTTPS sering memblokir koneksi `ws://localhost` (mixed content / Private Network Access), tidak bekerja dari perangkat terpisah/tablet/agent cloud, dan memaksa user menyalakan daemon lokal.

3. **Pendekatan 3: Cloud-Document-First MCP + Auto-Sync ke Browser (Tanpa Live RPC)**
   - Semua tool memodifikasi JSON di cloud lalu disinkronkan ke tab browser.
   - *Alasan ditolak:* AI tidak bisa mengambil screenshot viewport WebGL untuk melihat karyanya sendiri dan kehilangan eksekusi langsung fitur interaktif/geometri Three.js di `GuratEngine`.

---

## 5. Rancangan Arsitektur & Kontrak Teknis

### 5.1. Subsistem 1: Unified Studio Command Kernel (`src/engine/ai/`)

Satu paket modul TypeScript murni di `src/engine/ai/` menjadi sumber kebenaran tunggal untuk nama tool, JSON Schema parameter, validasi batas aman, dan format hasil bagi **AI bawaan** maupun **MCP Server**.

#### Katalog Tool Studio (28 Tool Terstruktur)
*Keputusan Arsitek: Mengelompokkan ratusan metode `GuratEngine` menjadi 28 tool komposit yang jelas daripada mengekspos 150+ fungsi mentah, agar model gratis maupun frontier bisa memilih tool secara akurat tanpa membebani konteks token.*

| Kategori | Nama Tool | Ringkasan Kemampuan | Live | Cloud Headless |
|---|---|---|---|---|
| **Inspeksi & Visual** | `get_gurat_capabilities` | Konvensi koordinat (`+Y` atas, skala unit, plane default), daftar studio, dan panduan ringkas menyusun karya 3D/2D. | Ya | Ya |
| | `inspect_scene` | Ringkasan terstruktur scene (studio aktif, tool/brush aktif, bounding box, jumlah objek, daftar group/canvas/layer/guide/volume/light/camera/bookmark/animation/comic) dengan paginasi per bagian. | Ya | Ya |
| | `capture_viewport` | Render PNG viewport WebGL (`maxWidth <= 1024`, opsional sudut kamera sementara tanpa mengubah kamera user) untuk inspeksi visual AI. | Ya | Tidak (`REQUIRES_LIVE_BROWSER`) |
| | `list_brushes` | Cari dan filter 32 brush pack bawaan + custom brush berdasarkan kategori, geometry kind, shader FX, atau kata kunci. | Ya | Ya |
| | `get_object_details` | Baca detail koordinat/properti berdasarkan ID stroke, fill, guide, canvas, volume, atau light (dibatasi maks 25 ID/panggilan). | Ya | Ya |
| **Gambar 3D/2D, Paint & Vector** | `configure_tool` | Ganti studio (`draw\|vector\|pixel\|comic`), brush aktif, dimensi `2d\|3d`, ukuran, opacity, warna, material (`shaded\|shadeless\|glow\|cutout\|glass`), pattern, shader FX, mirror, radial symmetry, stabilization, plane default. | Ya | Ya (simpan state dokumen terkait) |
| | `draw_strokes` | Buat batch 1 hingga 50 `StrokeData` 3D atau 2D sekaligus. Mendukung titik mentah `[x,y,z]` atau titik kontrol Catmull-Rom/Bezier yang di-sample halus otomatis dengan profil tekanan/taper, proyeksi ke `canvasId`/`layerId`, `groupId`, `frameIndex`, brush/material override, dan ekspansi mirror/radial. | Ya | Ya |
| | `draw_shapes` | Buat batch bentuk geometris (`line\|rectangle\|circle\|ellipse\|arc\|polygon\|star\|helix\|spiral`) di ruang 3D atau di atas canvas plane aktif sebagai stroke dan/atau fill native. | Ya | Ya |
| | `draw_vector_paths` | Buat/edit path Vector Studio (anchor & handle Bezier lokal XYZ, tertutup/terbuka, smooth, simplify, split). | Ya | Ya |
| | `create_fill_regions` | Buat batch `FillPolygonData` koplanar 3D/2D lengkap dengan contour, holes, warna/material/`FillTextureConfig`, dan ikatan group/canvas/layer. | Ya | Ya |
| | `paint_pixel_layer` | Cat pada layer pixel milik `CanvasPlaneData` (goresan kuas pixel, fill area, gradien, stamp warna) ke `PlaneLayers` (live) atau record cat bidang di `GuratProject` (headless). | Ya | Ya (operasi dasar pada plane paint) |
| | `create_custom_brush` | Daftarkan `CustomBrushDefinition` baru (geometry kind, grain texture, profile, taper, color dynamics, shader FX) ke brush registry dan `project.customBrushes`. | Ya | Ya |
| **Struktur 3D, Guide & Volume** | `manage_canvases_and_layers` | Buat/ubah/hapus/hinge/depth-stack `CanvasPlaneData`; tambah/ubah/reorder/visibility/lock/opacity layer dan `GroupData`. | Ya | Ya |
| | `manage_3d_guides` | Tambah/ubah/hapus primitive guide (`plane\|sphere\|cylinder\|cube\|cone\|torus`), loft dari stroke terpilih, revolve stroke, bend guide, atur guide lock/isolate/opacity. | Ya | Ya (primitive/meta; loft/revolve kompleks ditandai bila butuh live solver) |
| | `manage_volumes_and_assets` | Buat/ubah/hapus `ExtrudedVolumeData` (tinggi, tebal dinding, bukaan) serta tempatkan/ubah/unlink `AssetInstanceData` dari `STARTER_ASSET_DEFINITIONS`. | Ya | Ya |
| | `manage_measurements_and_guides_2d` | Kalibrasi skala pengukuran, tambah/hapus `DimensionAnnotationData`, atur grid/perspektif `DrawingGuideConfig`, tempatkan stencil. | Ya | Ya |
| **Edit, Transform & Riwayat** | `transform_objects` | Translate, rotate, scale, duplikasi, restyle warna/brush/material/ketebalan, smooth/simplify, pindah group/canvas/frame, atau hapus stroke/fill/guide/canvas/volume berdasarkan ID. | Ya | Ya |
| | `apply_group_modifiers` | Atur opacity, visibility, lock, hierarki parent, line boil, dan build-on draw modifier pada grup. | Ya | Ya |
| | `undo_redo` | Undo atau redo N langkah pada `CommandHistory` (live) atau kembalikan revisi cloud sebelumnya. | Ya | Terbatas (snapshot revisi terakhir) |
| **Kamera, Cahaya & Lingkungan** | `set_camera` | Atur target, azimuth, polar, distance, fov, proyeksi `perspective\|orthographic`, view preset (`front\|back\|left\|right\|top\|bottom\|iso`), atau fit-to-scene. | Ya | Ya |
| | `manage_bookmarks` | Tambah, ubah, lompat ke, atau hapus `CameraBookmark`. | Ya | Ya |
| | `set_environment_and_lights` | Atur preset lingkungan, warna latar, grid, tekstur kertas, arah matahari/bulan, bayangan, toon shading, bloom, DoF, pixelate; tambah/ubah/hapus lampu `point`/`spot`. | Ya | Ya |
| **Animasi, Storyboard & Komik** | `manage_animation` | Aktif/nonaktifkan timeline, atur fps/frameCount/currentFrame/loop/onionSkin/frameHold, tambah/ubah/hapus keyframe gerak grup. | Ya | Ya |
| | `manage_storyboard_and_audio` | Tambah/urutkan/hapus `StoryboardShotData` dan `AudioMarkerData`. | Ya | Ya |
| | `manage_comic` | Buat/ubah konfigurasi `ComicDocument`, tambah/belah/atur `ComicPanel` (ikatan kamera & frame), tambah dekorasi (`Text\|Balloon\|SFX\|Tone\|Speed lines`), dan render panel (live). | Ya | Ya (layout & metadata; render panel butuh live) |
| **Project, Batch & Export** | `manage_projects` | Daftar project cloud user, buat project baru (kosong atau dari `STARTER_TEMPLATES`), buka/ganti project, simpan ke cloud, ubah nama project. | Ya | Ya |
| | `export_artwork` | Export PNG/JPEG/WebP, SVG, OBJ, GLB, ORA, atau `.gurat` JSON. Di mode live mengembalikan data/unduhan; di mode cloud mendukung `.gurat` JSON dan SVG murni, sedangkan export berbasis WebGL mengembalikan `REQUIRES_LIVE_BROWSER`. | Ya | Parsial (`.gurat` & SVG) |
| | `run_studio_batch` | Jalankan 2 hingga 20 panggilan tool berurutan dalam **satu round-trip dan satu transaksi Undo** (atomik jika gagal di tengah, atau laporan parsial terstruktur). | Ya | Ya |

#### Kontrak Eksekutor Ganda
- **`LiveEngineExecutor` (`src/engine/ai/LiveEngineExecutor.ts`):**
  - Membungkus setiap panggilan tunggal maupun `run_studio_batch` ke dalam **satu entri komposit `CommandHistory`** berlabel jelas (misalnya `AI: Draw isometric cafe walls`), sehingga pengguna cukup menekan Undo sekali untuk membatalkan satu giliran AI.
  - Menggunakan API publik `GuratEngine` (dan menambah helper mutasi tervalidasi yang belum terbuka di `GuratEngine`, seperti `commitProgrammaticStrokes`, `commitProgrammaticFills`, `applyAiTransformBatch`) tanpa merusak event bus maupun sinkronisasi `collabStudioOp`.
  - Menghormati `readOnlyViewerMode` (menolak mutasi jika user sedang jadi viewer di room collab).
- **`HeadlessProjectExecutor` (`src/engine/ai/HeadlessProjectExecutor.ts`):**
  - Pure TypeScript tanpa impor DOM/Three.js WebGL; menerima `GuratProject` terdeserialisasi dari `GuratSerializer` dan menghasilkan `{ project: GuratProject, result: ToolResult, changed: boolean }`.
  - Dipakai bersama oleh backend MCP (Cloud Fallback di Cloudflare Pages Functions) dan test unit Vitest.
- **Batas Keamanan Payload per Panggilan:**
  - Maksimal 50 stroke per `draw_strokes`, 512 titik per stroke, 20 operasi per `run_studio_batch`, seluruh angka divalidasi `Number.isFinite`, warna divalidasi hex `#RRGGBB`, ukuran proyek akhir <= `MAX_CLOUD_PROJECT_BYTES` (15 MB).

---

### 5.2. Subsistem 2: Gurat AI Bawaan (100% Gratis + OpenRouter OAuth + BYOK + Ollama)

#### Jalur Provider (Modular Registry)
1. **`gurat-free` (Default, 100% Gratis $0, Tanpa Setup):**
   - Endpoint `POST /api/ai/chat` (streaming SSE) di Cloudflare Pages Functions.
   - Menggunakan binding **Cloudflare Workers AI** (`"ai": { "binding": "AI" }` di `wrangler.jsonc`, memanfaatkan kuota gratis 10.000 Neurons/hari pada Cloudflare Free) dengan model tool-calling terbuka yang lolos tier Free dan dapat diganti lewat env var `GURAT_FREE_AI_MODEL`.
   - Mendukung fallback env opsional (`GURAT_FREE_AI_FALLBACK_URL`, `GURAT_FREE_AI_FALLBACK_KEY`, `GURAT_FREE_AI_FALLBACK_MODEL`) apabila operator ingin menopang kuota gratis tambahan lewat penyedia gratis lain (misalnya Gemini API free tier, Groq free tier, atau OpenRouter `:free`).
   - Dilindungi **dua lapis batas di D1**: (a) rate limit per akun/IP (`rate_limits`) dan (b) **global daily circuit breaker** (batas permintaan/estimasi Neuron harian terkonfigurasi lewat env var) agar layanan tetap aman di $0 dan tidak mengganggu fitur Gurat lainnya.
   - Skema tool untuk `gurat-free` dikirim dalam format ringkas (atau 2-tahap: katalog inti + `get_gurat_capabilities` / kelompok tool sesuai studio aktif) untuk menghemat token dan Neuron.
   - Saat kuota harian server habis, respons mengembalikan kode terstruktur `FREE_QUOTA_EXCEEDED` beserta waktu reset, dan UI langsung menawarkan pilihan aktif yang juga gratis (OpenRouter OAuth, Ollama lokal, BYOK, atau Offline Procedural Helper).
2. **`openrouter-oauth` (Gratis/Fleksibel, Login OAuth 1-Klik di Browser):**
   - Mengimplementasikan alur resmi **OpenRouter OAuth PKCE** (`https://openrouter.ai/auth` -> callback ke Gurat -> tukar `code` + `code_verifier` ke API key OpenRouter milik user langsung di browser).
   - User bisa langsung memilih model gratis (`:free`) maupun model vision/frontier dari akun OpenRouter mereka sendiri tanpa salin-tempel API key manual.
3. **`byok` (API Key Sendiri):**
   - Mendukung vendor terkurasi langsung dari browser via CSP eksplisit (OpenAI, Google Gemini, OpenRouter, Groq, DeepSeek, Together), serta Anthropic dan endpoint OpenAI-compatible publik HTTPS kustom melalui relay stateless `POST /api/ai/proxy` dengan proteksi anti-SSRF ketat (HTTPS only, blokir IP privat/loopback/metadata, wajib CSRF, tanpa penyimpanan/logging key).
4. **`local-ollama` (100% Gratis Tanpa Batas di Komputer User):**
   - Terhubung langsung dari browser ke `http://localhost:11434` / `http://127.0.0.1:11434` (Ollama) atau `http://localhost:1234` / `http://127.0.0.1:1234` (LM Studio) yang diizinkan eksplisit di `public/_headers`, dengan deteksi daftar model terpasang otomatis dan panduan ringkas mengaktifkan `OLLAMA_ORIGINS` bila diblokir CORS lokal.
5. **`offline-helper` (Deterministik Offline, 0 Token):**
   - Kumpulan resep prosedural lokal untuk tugas terstruktur cepat (buat ruangan isometrik, tata palet + cahaya studio, susun grid/depth stack, bentuk objek parametrik dasar, atau jalankan Local Relief 3D) yang berjalan 100% di browser tanpa jaringan.
6. **Slot Ekstensi Masa Depan (Internal Saja, Tidak Ditampilkan di UI Sekarang):**
   - Interface `AiProviderAdapter` sudah menyertakan metadata `billingMode: 'free' | 'byok' | 'metered'` dan hook opsional verifikasi kuota D1 agar nanti ketika **Gurat 3D Specialist (berbayar)** siap, tinggal ditambahkan sebagai adapter baru yang terhubung ke sistem pembayaran Stripe dan Midtrans eksisting.

#### Alur Loop Agentik di Browser (`src/services/guratAi.ts`)
- Setiap permintaan user menjalankan loop agentik terkendali (batas default 10 langkah tool per prompt, tombol **Hentikan** selalu aktif):
  1. Kumpulkan ringkasan konteks kanvas aktif (`inspect_scene` ringan; jika model mendukung vision dan user mengaktifkan opsi "Sertakan tampilan kanvas", sertakan snapshot viewport terkompresi <= 768px).
  2. Kirim percakapan + definisi tool ringkas ke provider aktif (streaming teks dan tool call).
  3. Jalankan setiap tool call lewat `LiveEngineExecutor` secara real-time di kanvas dan tampilkan jejak langkahnya (nama aksi, jumlah objek dibuat/diubah, tombol Undo giliran ini).
  4. Kembalikan hasil tool ke model hingga selesai menjawab atau user menekan Hentikan.
- Prompt sistem AI Gurat menyertakan **panduan komposisi 3D/2D khusus Gurat** (skala dunia default, sistem sumbu `+Y` atas, layering kedalaman Z seperti pola [GuratMascotArtwork.ts](file:///E:/BIGprojek/gurat/src/engine/core/GuratMascotArtwork.ts), pemilihan brush pack sesuai gaya, serta saran memeriksa hasil lewat `capture_viewport` bila vision aktif).

---

### 5.3. Subsistem 3: Live Canvas Bridge + Automatic Cloud Fallback

#### Arsitektur Jembatan Live (`workers/collab`)
*Keputusan Arsitek: Menambahkan class Durable Object kedua (`GuratAgentBridge`) di worker `workers/collab` yang sudah ada, dengan autentikasi HMAC memakai `COLLAB_TOKEN_SECRET` (atau `MCP_BRIDGE_SECRET` opsional), agar tidak perlu menambah deployment Cloudflare baru dan tetap 100% bisa diuji di Vitest.*

1. **Koneksi Tab Browser ke Bridge (Lazy untuk Hemat Kuota DO Free):**
   - Tab browser **tidak** membuka WebSocket untuk setiap user biasa. Koneksi `GuratAgentBridge` hanya diaktifkan jika user sudah login **dan** memenuhi salah satu kondisi: (a) memiliki minimal 1 grant OAuth MCP atau API key MCP aktif (dicek dari `/api/mcp/status` ringan saat login), atau (b) user mengaktifkan toggle **Live AI Bridge** secara manual di Panel AI / Pengaturan.
   - Saat aktif, browser meminta token singkat (TTL 15 menit, auto-refresh) dari `POST /api/mcp/bridge-token` (cookie-auth + CSRF), lalu membuka Hibernation WebSocket ke `${COLLAB_WORKER_URL}/agent-bridge/ws?token=...` dan mengirim registrasi `{ tabId, projectId, projectName, activeStudio, focusedAt }`.
   - Tab mengirim pembaruan fokus saat `visibilitychange`/`focus` atau saat ganti project/studio.
2. **Routing Otomatis dari Remote MCP (`/api/mcp`):**
   - Ketika sebuah tool MCP dipanggil untuk `userId`:
     - Jika tool memang spesifik manajemen daftar cloud project (`manage_projects` dengan aksi `list_cloud` atau `target: "cloud"`), langsung akses D1+R2.
     - Selain itu, `/api/mcp` memanggil `${COLLAB_WORKER_URL}/agent-bridge/dispatch` (dengan header HMAC internal terverifikasi):
       - **Jika ada tab live terhubung** (dan `projectId` cocok jika pemanggil menargetkan project tertentu, atau tab paling terakhir fokus jika tidak ditentukan):
         - Durable Object meneruskan `rpc:request { requestId, tool, args, callerName }` ke tab via WebSocket.
         - Tab mengeksekusi via `LiveEngineExecutor` dan membalas `rpc:response { requestId, ok, result, images? }` (timeout 25 detik).
         - Durasi eksekusi, nama agent pemanggil (mis. `Claude Code`), dan tombol **Undo** langsung muncul di banner/log aktivitas AI studio.
       - **Jika tidak ada tab live terhubung** (atau user menjeda Live Bridge, atau menargetkan `projectId` lain yang tidak sedang terbuka):
         - `/api/mcp` otomatis masuk ke jalur **Cloud Fallback**:
           1. Tentukan project target: `projectId` eksplisit dari parameter, atau project terakhir yang dimodifikasi user di `user_projects` (atau buat project baru jika user belum punya project cloud dan memanggil aksi buat karya baru, dengan nama jelas).
           2. Cek ukuran `byte_size` terhadap batas aman headless Cloudflare Free (`MAX_HEADLESS_MCP_PROJECT_BYTES`, default 4 MB). Jika melebihi batas, kembalikan error terstruktur `PROJECT_TOO_LARGE_FOR_HEADLESS` dengan saran membuka project di browser agar berjalan di mode Live.
           3. Baca JSON project dari R2 (`ASSETS_BUCKET`), jalankan `HeadlessProjectExecutor`.
           4. Jika `changed === true`, validasi batas payload, simpan kembali JSON ke R2, dan perbarui baris `user_projects` di D1 secara atomik (`updated_at`, `client_updated_at`, `stroke_count`, `byte_size`).
           5. Sertakan metadata `executionMode: "cloud"` (atau `"live"`) pada setiap respons tool agar agent tahu persis apakah ia sedang mengedit kanvas terbuka atau project cloud!

---

### 5.4. Subsistem 4: Remote Cloud MCP Server + OAuth 2.1 + Personal API Keys

#### Migrasi Database D1 Baru (`migrations/0005_ai_mcp_oauth.sql`)
Menambahkan 4 tabel baru dengan pola hash-only seperti `sessions`:
- `mcp_oauth_clients`: `client_id`, `client_name`, `redirect_uris_json`, `grant_types_json`, `token_endpoint_auth_method`, `created_at` (untuk Dynamic Client Registration RFC 7591 dan preset agent).
- `mcp_oauth_codes`: `code_hash` (PK), `client_id`, `user_id`, `redirect_uri`, `scope`, `code_challenge`, `code_challenge_method` (`S256`), `expires_at`, `used_at`.
- `mcp_oauth_tokens`: `token_hash` (PK), `token_type` (`access` | `refresh`), `family_id`, `client_id`, `user_id`, `scope`, `expires_at`, `revoked_at`, `created_at`, `last_used_at`.
- `mcp_api_keys`: `id`, `user_id`, `name`, `key_prefix` (mis. `grt_pat_a1b2`), `key_hash` (UNIQUE), `scopes_json`, `last_used_at`, `revoked_at`, `created_at`.

#### Endpoint MCP & OAuth 2.1 (`functions/`)
- **Discovery Metadata (wajib untuk MCP OAuth otomatis di Claude Code, Codex, Antigravity, OpenCode, Droid CLI):**
  - `GET /.well-known/oauth-protected-resource` (RFC 9728): menunjuk ke resource `/api/mcp` dan authorization server origin Gurat.
  - `GET /.well-known/oauth-authorization-server` (RFC 8414): mendeklarasikan `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ["S256"]`, `scopes_supported: ["studio:read", "studio:write", "projects:write"]`.
- **Alur OAuth 2.1 PKCE:**
  - `POST /api/oauth/register` (RFC 7591 Dynamic Client Registration dengan rate limit dan validasi `redirect_uris`: hanya `http://127.0.0.1:*`, `http://localhost:*`, custom URI scheme agent yang sah, atau HTTPS valid).
  - `GET /api/oauth/authorize` -> merender/mengarahkan ke layar persetujuan `/oauth/consent` di React app (jika belum login, mengarahkan ke AuthModal Gurat lalu kembali ke consent).
  - `POST /api/oauth/authorize` (cookie-auth + CSRF) -> user menyetujui scope -> menerbitkan authorization code berumur 5 menit dan redirect balik ke `redirect_uri`.
  - `POST /api/oauth/token` -> verifikasi `code_verifier` (PKCE S256) atau `refresh_token` rotasi -> menerbitkan `access_token` (1 jam) + `refresh_token` (30 hari).
  - `POST /api/oauth/revoke` & `GET /api/oauth/grants` -> melihat dan mencabut akses aplikasi agent yang terhubung dari menu Pengaturan Gurat.
- **Personal API Key Management:**
  - `GET /api/mcp/keys`, `POST /api/mcp/keys`, `DELETE /api/mcp/keys/:id` (cookie-auth + CSRF).
- **MCP Protocol Endpoint (`POST /api/mcp` & `GET /api/mcp`):**
  - Mengimplementasikan **MCP Streamable HTTP (JSON-RPC 2.0)** sesuai spesifikasi MCP terbaru (stateless request/response JSON atau SSE untuk notifikasi progres, header `MCP-Protocol-Version`).
  - Menerima `Authorization: Bearer <oauth_access_token | grt_pat_...>`. Jika tanpa token atau kadaluarsa, mengembalikan `401 Unauthorized` lengkap dengan header `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"` agar agent MCP langsung memicu alur OAuth browser secara otomatis!
  - Metode MCP yang didukung:
    - `initialize` / `notifications/initialized` / `ping`
    - `tools/list` & `tools/call` (28 tool studio + pengembalian blok `image` PNG base64 untuk `capture_viewport`)
    - `resources/list` & `resources/read` (`gurat://scene/current`, `gurat://brushes/catalog`, `gurat://projects/list`, `gurat://guides/3d-drawing-handbook`)
    - `prompts/list` & `prompts/get` (prompt siap pakai seperti `sketch-3d-scene`, `illustrate-2d-layer`, `create-comic-page`, `light-and-stage`)

---

### 5.5. Subsistem 5: CLI Global Installer & Stdio Bridge (`packages/gurat-mcp/`)

Paket Node.js mandiri (TypeScript, di-bundle menjadi 1 file ESM mandiri termasuk `HeadlessProjectExecutor` tanpa impor relatif runtime `../../src`) di `packages/gurat-mcp/` dengan nama paket `@gurat/mcp-cli`.

#### Strategi Distribusi (Repo / GitHub Dulu, Tanpa Publish npm Publik)
- **Prioritas Utama untuk Agent Modern (0 instalasi npm):** UI Pengaturan Gurat menampilkan **Remote MCP URL langsung (`<origin>/api/mcp`)** lengkap dengan perintah resmi atau snippet JSON/TOML masing-masing agent (Claude Code, Codex, Antigravity, OpenCode, Droid CLI). Jalur ini memakai OAuth 2.1 bawaan MCP sehingga langsung jalan tanpa mengunduh paket npm apa pun.
- **Instalasi Global via CLI & Fallback `stdio`:** Paket `packages/gurat-mcp` dijalankan dari repo lokal (`npm run mcp -- ...` / binary lokal `packages/gurat-mcp/dist/cli.mjs` / `npm link`) atau dari repositori GitHub resmi Gurat (setelah di-push), tanpa pernah menulis perintah `npx gurat-mcp` yang belum dipublish ke registry npm publik. Saat `install` menulis entri `stdio`, installer menulis **path binary lokal yang terverifikasi** (`node <abs-path-to-cli.mjs> serve`) atau sumber GitHub/npm yang secara eksplisit dikonfigurasi user lewat flag `--command`.

#### Perintah CLI
1. **`gurat-mcp install [--agents all|claude|codex|antigravity|opencode|droid] [--url <origin>] [--mode auto|http|stdio] [--dry-run]`**
   - Mendeteksi sistem operasi (Windows, macOS, Linux) dan lokasi konfigurasi global setiap agent:
     - **Claude Code:** memakai `claude mcp add --scope user --transport http gurat <url>/api/mcp` jika CLI tersedia, atau merge aman ke `~/.claude.json`.
     - **Codex CLI:** merge blok `[mcp_servers.gurat]` ke `~/.codex/config.toml` (tanpa merusak tabel TOML lain, backup `.bak` otomatis).
     - **Antigravity:** merge entri `gurat` ke `~/.gemini/antigravity/mcp_config.json`.
     - **OpenCode:** merge entri `gurat` ke `~/.config/opencode/opencode.json` (atau `%APPDATA%\opencode\opencode.json` di Windows).
     - **Droid CLI (Factory):** merge entri `gurat` ke `~/.factory/mcp.json`.
     - **Agent Lain:** flag `--print-config` menampilkan snippet JSON/TOML siap salin untuk Cursor, Windsurf, Cline, Zed, atau agent MCP lainnya.
   - Mode `auto` memilih Remote Streamable HTTP untuk agent yang mendukung OAuth MCP native, dan `stdio` (menunjuk ke path binary terverifikasi `node <resolved-cli.mjs> serve` atau perintah `--command` kustom) untuk agent yang hanya mendukung `stdio` atau jika user meminta `--mode stdio`.
   - Selalu membuat cadangan file konfigurasi sebelum menulis dan mendukung `--dry-run` untuk pratinjau perubahan.
2. **`gurat-mcp login [--url <origin>] [--api-key <key>]`**
   - Menjalankan alur OAuth 2.1 PKCE via browser + server loopback sementara di `127.0.0.1`, atau menyimpan API key Gurat bila `--api-key` dipakai.
   - Menyimpan kredensial di `%APPDATA%\gurat-mcp\credentials.json` (Windows) atau `~/.config/gurat-mcp/credentials.json` dengan izin `0600` (POSIX).
3. **`gurat-mcp serve [--url <origin>] [--local-file <path.gurat>]`**
   - Berperan sebagai MCP server lokal via `stdio` (JSON-RPC newline-delimited) yang meneruskan setiap tool call ke `${origin}/api/mcp` (dengan auto-refresh token OAuth) sehingga **agent mana pun yang mendukung `stdio` langsung terhubung ke Gurat Live Canvas & Cloud**.
   - Jika `--local-file` diberikan (atau tool dipanggil dengan jalur file lokal saat mode offline), juga dapat mengedit file `.gurat` lokal langsung memakai `HeadlessProjectExecutor` yang ter-bundle.
4. **`gurat-mcp status` / `gurat-mcp doctor` / `gurat-mcp logout` / `gurat-mcp uninstall`**
   - Mengecek status login, apakah ada tab browser Gurat yang sedang live, menguji ping `/api/mcp`, mencabut token, atau menghapus entri Gurat dari konfigurasi agent secara bersih.

---

## 6. Desain Antarmuka, Multi-Bahasa (`src/i18n/`) & Kepatuhan Antislop (Mode DURING)

### Design Read & Dials
> Reading this as: Operate-mode 3D/2D studio AI assistant drawer, MCP setup workbench, and OAuth consent page for digital artists and developers, in Gurat's minimalist translucent studio language from [DESIGN.md](file:///E:/BIGprojek/gurat/DESIGN.md), dial **ENERGY 1 / RHYTHM 2 / MOTION 1**.

### Lapisan Multi-Bahasa (`src/i18n/`)
- Seluruh label, prompt pemula, pesan status, error, dan layar persetujuan OAuth untuk fitur baru ditaruh pada modul terjemahan ringan `src/i18n/` (`Locale = 'en' | 'id'`, dengan tipe kamus terstruktur agar bahasa baru dan lokalisasi seluruh Studio Gurat nantinya tinggal menambah file kamus).
- Default awal mengikuti bahasa UI Studio eksisting (**English `en`**) dengan opsi pemilih bahasa UI di `Settings > Workspace` (tersimpan di `gurat-ui-prefs-v1`, atau deteksi `id` opsional saat pertama buka jika dipilih user).
- Isi percakapan AI dan balasan agent otomatis mengikuti bahasa yang diketik pengguna (Indonesia, Inggris, atau bahasa lain).

### Permukaan UI yang Ditambahkan (Semua 100% Memakai `--studio-*` Tokens)
1. **Tombol Akses di `TopBar.tsx`:**
   - Satu tombol kontrol `40px` (`.studio-btn` / `.studio-chip`) dengan label aksesibel `Gurat AI` dan indikator titik status kecil fungsional (hanya muncul saat AI sedang bekerja atau Live MCP Bridge terhubung; bukan lencana dekoratif).
   - Mendukung `handedness` (Left-Handed Mode) dan shortcut keyboard.
2. **`AiStudioDrawer.tsx` (Panel Mengambang Sisi Kanvas, Pola Sejajar `StageDrawer.tsx`):**
   - **Fokus:** Kanvas 3D tetap terbuka luas; panel bisa diperkecil, digeser (desktop), atau berubah jadi bottom-sheet rapi di mobile tanpa overflow horizontal.
   - **Isi fungsional:**
     - Header ringkas: pemilih provider aktif (`Gurat Free` / `Gurat Gratis`, `OpenRouter`, `API Key`, `Local Ollama` / `Ollama Lokal`, `Offline Helper` / `Bantu Offline`), status **Live Bridge** (klik untuk buka pengaturan MCP), dan tombol tutup (`Escape`).
     - Area percakapan + **Execution Trace**: setiap giliran AI menampilkan daftar langkah nyata yang dijalankan di kanvas, disertai tombol **Undo AI Step / Undo Langkah AI** yang langsung memanggil `engine.undo()`.
     - Composer bawah: textarea dengan label aksesibel, toggle sertakan tampilan kanvas (aktif otomatis hanya jika model mendukung vision), tombol Kirim / Hentikan (saat streaming).
     - **State Lengkap (R-27):**
       - *Empty state:* 3 contoh perintah konkret khas Gurat yang langsung bisa diklik (sketsa ruangan isometrik 3D, ilustrasi 2D berlapis di plane, atur pencahayaan & sudut kamera) + penjelasan singkat bahwa seluruh hasil bisa diedit manual.
       - *Loading/Streaming state:* streaming teks + indikator langkah tool aktif + tombol Hentikan.
       - *Error state:* pesan penyebab jelas (kuota harian habis, CORS Ollama, key tidak valid, jaringan putus) + tombol Coba Lagi atau ganti provider dalam 1 klik.
3. **Tab `AI & MCP` di `SettingsModal.tsx` (serta akses cepat dari `AiStudioDrawer`):**
   - **Bagian 1: Koneksi Provider AI (Gratis, OpenRouter OAuth, BYOK, Ollama):**
     - Menampilkan status nyata kuota Gurat Gratis (dari endpoint `/api/ai/status`), tombol hubungkan OpenRouter OAuth, form BYOK (pilihan provider, input password key dengan toggle tampilkan, pilihan simpan sesi saja vs browser lokal, tombol Uji Koneksi nyata), dan konfigurasi Ollama/LM Studio lokal dengan tombol Deteksi Model.
   - **Bagian 2: Hubungkan Agent MCP Global:**
     - Toggle **Live Canvas Bridge** + status koneksi real-time (terhubung ke tab ini / dijeda / perlu login) + log 10 aksi agent terakhir.
     - Alamat Remote MCP (`<origin>/api/mcp`) dengan tombol Salin.
     - Blok **Global Agent Setup** dengan tab nyata untuk: **Claude Code** (Remote HTTP OAuth 1-perintah `claude mcp add`), **Codex**, **Antigravity**, **OpenCode**, **Droid CLI**, **CLI Auto-Installer** (perintah repo/GitHub yang valid tanpa hardcode paket npm palsu), dan **Lainnya (JSON/TOML)**, masing-masing punya tombol Salin yang berfungsi.
     - Manajemen **Personal API Keys** (buat key baru dengan nama, salin sekali saat dibuat, cabut key) dan daftar **Aplikasi OAuth Terhubung** (cabut akses kapan saja).
4. **Halaman Persetujuan OAuth (`/oauth/consent` di `App.tsx`):**
   - Kartu terpusat `.studio-popover rounded-[26px]` menampilkan logo [GuratLogo.tsx](file:///E:/BIGprojek/gurat/src/ui/components/GuratLogo.tsx), nama aplikasi agent yang meminta akses (mis. `Claude Code`, `Codex`, `Antigravity`), daftar izin yang diminta secara lugas, akun Gurat yang sedang login, serta tombol **Allow / Izinkan** dan **Deny / Tolak** (terlokalisasi via `src/i18n/`).

### Daftar Kunci Kualitas Antislop (Wajib Terpenuhi saat Implementasi)
- **R-02:** Nol karakter em dash (`—`) di seluruh copy UI, dokumentasi, dan prompt default.
- **R-03 & R-39:** Responsif penuh di mobile & tablet (`min-h-11` / `44px` tap target di mobile, `40px` di desktop studio), `cursor: pointer`, elemen semantik `<button>`/`<a href>`, label `<label>` terlihat untuk semua input, `aria-label` untuk tombol ikon, `prefers-reduced-motion: reduce`.
- **R-04:** Tidak memakai ikon Sparkle/Robot/Orb generik sebagai dekorasi; gunakan ikon fungsional yang mewakili aksi studio (mis. ikon kuas/terminal/colokan/lapisan sesuai fungsi tombol).
- **R-09, R-16, R-36, R-38:** Nol buzzword pemasaran AI, nol statistik/klaim palsu, nol tombol bayar atau lencana "Pro" kosong untuk fitur 3D berbayar masa depan.
- **R-10, R-12, R-13:** Hanya memakai elevasi `.studio-popover` tunggal sesuai `DESIGN.md`; tanpa tumpukan glassmorphism berlapis atau efek glow neon.
- **R-23:** Tidak menciptakan logo vendor pihak ketiga palsu; tampilkan nama agent (Claude Code, Codex, Antigravity, OpenCode, Droid CLI) sebagai teks bersih dan gunakan `GuratLogo` eksisting untuk Gurat.
- **R-25, R-32, R-34:** Kontras WCAG AA terverifikasi pada mode Light dan Dark, fokus keyboard jelas (`2px --studio-accent`), modal/drawer tertutup dengan `Escape`.
- **R-26 & R-35:** Setiap kontrol benar-benar bekerja dan diverifikasi lewat build, tes, dan klik nyata sebelum selesai.

---

## 7. Rencana Pembagian Fase Implementasi (Untuk Tahap Planning)

Karena ini adalah proyek multi-subsistem, implementasi paling aman dibagi ke fase berurutan yang setiap fasenya bisa diuji dan diverifikasi tuntas:
1. **Fase 1: Unified Studio Command Kernel (`src/engine/ai/`)**
   - Skema 28 tool, validator keamanan, `LiveEngineExecutor` (plus helper mutasi tervalidasi di `GuratEngine` & transaksi Undo komposit), `HeadlessProjectExecutor`, dan unit test menyeluruh di Vitest.
2. **Fase 2: Built-in Free Gurat AI Backend & Studio UI**
   - Binding Workers AI di `wrangler.jsonc`, `/api/ai/chat`, `/api/ai/status`, `/api/ai/proxy` (allowlist CORS stateless), `src/services/guratAi.ts` (loop agentik + OpenRouter PKCE + BYOK + Ollama + Offline Helper), serta `AiStudioDrawer.tsx` & tab `AI & MCP` di `SettingsModal.tsx`.
3. **Fase 3: OAuth 2.1 Server, Personal API Keys, Live Bridge Durable Object & Remote MCP Endpoint**
   - Migrasi `migrations/0005_ai_mcp_oauth.sql`, `GuratAgentBridge` DO di `workers/collab`, client bridge di browser, endpoint `.well-known/*`, `/api/oauth/*`, `/api/mcp/keys`, `/api/mcp/bridge-token`, `/api/mcp` (Streamable HTTP + Live/Cloud routing otomatis), dan layar `/oauth/consent`.
4. **Fase 4: CLI Global Installer & Stdio Bridge (`packages/gurat-mcp/`) + Verifikasi Menyeluruh**
   - Paket CLI `gurat-mcp` (`install`, `login`, `logout`, `serve`, `status`, `doctor`, `uninstall`) dengan test unit lengkap untuk merger config Claude Code, Codex, Antigravity, OpenCode, dan Droid CLI, lalu verifikasi end-to-end dan Antislop Delivery Gate.

---

## 8. Hal yang Diserahkan ke Builder (Left to the Builder)

- Pemilihan model default spesifik di katalog Cloudflare Workers AI yang paling stabil untuk tool-calling saat implementasi (harus tetap bisa dioverride lewat env var `GURAT_FREE_AI_MODEL`).
- Detail struktur file internal di dalam `src/engine/ai/` dan `functions/api/_lib/` selama mematuhi zero-external-dependency di `functions/` dan lulus `npm run build` serta `npm test`.
- Pemetaan detail properti internal `PlaneLayers` untuk mode headless `paint_pixel_layer` agar konsisten dengan `PlanePaint.ts` dan `GuratSerializer.ts`.
- Konfigurasi nilai batas rate limit harian awal (sebaiknya bisa dikonfigurasi lewat env var `wrangler.jsonc` dengan default aman, misalnya 30 permintaan/hari per user login dan 10 permintaan/hari per tamu).
- Urutan rinci task TDD dan fixture test di dalam fase-fase pada bagian 7.

---

## 9. Ringkasan Keputusan Arsitek untuk Diperiksa Pengguna

Poin-poin berikut diisi sebagai keputusan teknis yang masih dapat dikoreksi sebelum masuk tahap rencana implementasi:
1. **28 tool studio komposit + `run_studio_batch`** (mengelompokkan fitur Gurat agar LLM akurat dan 1 giliran AI = 1 klik Undo).
2. **Pengaman Cloudflare Free ($0):** Binding Workers AI + **global daily circuit breaker di D1**, **Lazy Live Bridge** (hanya menyambung DO saat user punya grant/API key MCP atau menyalakan toggle Live Bridge), serta batas aman mutasi headless server **4 MB** (file lebih besar otomatis diarahkan ke mode Live di browser yang 0 ms CPU Cloudflare).
3. **Keamanan CSP & Proxy BYOK:** `public/_headers` `connect-src` tetap ketat tanpa wildcard `https:` (hanya menambah daftar vendor AI terkurasi + loopback Ollama/LM Studio), sementara Anthropic & endpoint kustom publik HTTPS lewat `/api/ai/proxy` stateless dengan proteksi anti-SSRF ketat mengikuti pola `functions/api/brushes/fetch-url.ts`.
4. **`GuratAgentBridge` Durable Object ditempatkan di worker `workers/collab` eksisting** dan dipanggil oleh Pages Functions via HMAC internal (tidak butuh infrastruktur Cloudflare baru).
5. **Remote HTTP MCP diutamakan di UI, CLI `packages/gurat-mcp` (`@gurat/mcp-cli`) didistribusikan dari repo/GitHub dulu** (tanpa hardcode perintah `npx` npm publik yang belum dipublish).
6. **Lapisan i18n ringan (`src/i18n/`)** mulai dari `en` (default konsisten dengan Studio eksisting) + `id`, siap diperluas ke seluruh aplikasi dan bahasa lainnya.
7. **Tidak menampilkan tombol bayar/Pro palsu di UI saat ini**, sementara struktur adapter provider di kode sudah siap menerima model 3D spesialis berbayar di masa depan.
