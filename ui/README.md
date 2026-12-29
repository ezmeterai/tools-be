# ezMeterai Recon UI

Antarmuka web operasional untuk layanan rekonsiliasi dan pemantauan settlement Flip pada `mcp-go` (`flip-recon-mcp` v2.0.0). Dibangun dengan React 19, TypeScript, Vite 6, Tailwind CSS v4, React Router v7, TanStack Query, TanStack Table, Lucide, Zod, dan font lokal `IBM Plex Sans` + `IBM Plex Mono`.

Backend Go (`mcp-go`) tetap zero-touch: seluruh komunikasi dari browser melalui same-origin proxy **Cloudflare Pages Functions** (`functions/api/[[path]].ts`) yang membungkus modul handler Web-standard portabel (`server/proxy.ts`).

## Halaman Utama

- `/` — **Ringkasan operasional**: indikator selisih terbuka, dana belum settled, arus cair bersih, batas SLA, grafik settlement harian, dan daftar run 7 hari terakhir.
- `/reconciliation` — **Rekonsiliasi & selisih**: filter kategori/status, drawer detail 2-sisi, batch **Verifikasi & resolve invoice** (Mode 1, maks 100 invoice), tab run harian (`single_date`), modal konfirmasi **Hitung ulang rekon harian** (Mode 2, maks 14 hari, tanpa notif WA), dan ekspor CSV.
- `/settlements` — **Dana tertahan & settlement**: sub-tab *Belum settled* (filter hari kalender/kerja Sen–Jum, breakdown per tanggal & channel, sampel tertua) dan sub-tab *Settlement harian* (rentang hingga 90 hari, grafik, baris expandable per channel), keduanya mendukung ekspor CSV.
- `/search` — **Cari & investigasi transaksi**: pencarian tunggal (shortcut `/`) dan batch hingga 25 identifier dengan toggle opsional `live_check` ke Flip API, menampilkan Slip Komparasi 2-Sisi (`Flip ⇄ ezMeterai`) dan tombol verifikasi per invoice.
- `/sync` — **Sinkronisasi & status sistem**: pemicu `sync_transactions` (default `max_pages=20` dengan tombol lanjut dari `next_page` bila parsial), pemeriksaan `GET /api/health`, metadata `GET /api/meta`, dan informasi jadwal cron internal `01:00 WIB`.

## Pengembangan Lokal

```bash
cd ui
npm install
cp .dev.vars.example .dev.vars
# Isi MCP_ADMIN_SECRET di .dev.vars untuk terhubung ke mcp-go lokal (http://127.0.0.1:8080)
```

Menjalankan UI + proxy Pages Functions lokal:

```bash
npm run build
npm run dev:pages
```

Untuk pengembangan cepat frontend saja (dengan proxy `/api` ke port `8788`):

```bash
npm run dev
```

## Verifikasi Kualitas

```bash
npm run typecheck
npm test
npm run build
```

Output build statis tersedia di `ui/dist/`.

## Environment Variables & Secrets (Cloudflare Pages)

Seluruh variabel ini **hanya** dibaca di runtime server-side Pages Functions (`functions/api/[[path]].ts`), tidak pernah masuk bundle browser (`VITE_*`).

| Nama | Tipe | Production | Staging |
| --- | --- | --- | --- |
| `ENVIRONMENT` | Plaintext Var | `production` | `staging` |
| `MCP_UPSTREAM_URL` | Plaintext Var | `https://tools.ezmeterai.id` | `https://tools-staging.ezmeterai.id` *(atau sesuai env staging)* |
| `CF_ACCESS_TEAM_DOMAIN` | Plaintext Var | `ezmeterai.cloudflareaccess.com` | `ezmeterai.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Plaintext Var | `<AUD App Access Recon>` | `<AUD App Access Recon>` |
| `UPSTREAM_TIMEOUT_MS` | Plaintext Var | `85000` | `85000` |
| `MCP_ADMIN_SECRET` | **Encrypted Secret** | `<ADMIN_SECRET prod mcp-go>` | `<ADMIN_SECRET staging>` |

Untuk GitHub Actions (`.github/workflows/ui-pages.yml`), tambahkan repository secrets:
- `CLOUDFLARE_API_TOKEN` (izin edit Cloudflare Pages)
- `CLOUDFLARE_ACCOUNT_ID`

## Deploy Cloudflare Pages & Setup Cloudflare Access

1. Buat project Cloudflare Pages bernama **`ezmeterai-recon-ui`** (framework preset *None*, root directory `ui`, build command `npm run build`, output directory `dist`).
2. Set plaintext vars dan encrypted secret `MCP_ADMIN_SECRET` pada tab *Settings → Environment variables* untuk Production dan Preview (`staging`).
3. Tambahkan custom domain:
   - Production: `recon.ezmeterai.id`
   - Staging (branch `staging`): `recon-staging.ezmeterai.id`
   - Biarkan `tools.ezmeterai.id` tetap mengarah ke Cloudflare Tunnel untuk agen Hermes.
4. Pada **Cloudflare Zero Trust → Access → Applications** (`ezmeterai.cloudflareaccess.com`), buat aplikasi self-hosted yang melindungi:
   - `recon.ezmeterai.id`
   - `recon-staging.ezmeterai.id`
   - `*.ezmeterai-recon-ui.pages.dev` (agar deployment preview tidak pernah terbuka tanpa autentikasi)
5. Salin nilai **Application Audience (AUD) Tag** ke variabel `CF_ACCESS_AUD` di Cloudflare Pages. Di luar `ENVIRONMENT=development`, proxy bersifat **fail-closed** (HTTP `503` jika `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD` kosong, HTTP `401` jika header `Cf-Access-Jwt-Assertion` tidak ada atau tidak valid).
6. Setiap panggilan tool mutasi (`run_reconciliation`, `sync_transactions`) dicatat sebagai structured JSON log berisi `actor_email` dari claim JWT Access, ringkasan parameter non-sensitif, status, dan `duration_ms` tanpa membocorkan secret.

## Portabilitas ke Workers Static Assets

Seluruh logika proxy berada di `server/proxy.ts`, `server/auth.ts`, dan `server/tool-schemas.ts` menggunakan Web Standard API murni (`Request`, `Response`, `fetch`, `crypto.subtle`). File `functions/api/[[path]].ts` hanya adapter tipis sehingga dapat dipindah ke Workers Static Assets (`[assets]` + Worker `fetch`) bila diperlukan di masa depan.
