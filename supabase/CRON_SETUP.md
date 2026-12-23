# Auto-Sync Berkala (`/api/cron-sync`) — GudangKita Verifikasi

Endpoint `GET /api/cron-sync` menarik pesanan aktif **kemarin s.d. hari ini (WIB)** dari Pusat Integrasi (Shopee & TikTok Shop), memfilter status aktif ala BigSeller (`SKIPPED`: `SHIPPED`/`COMPLETED`/`DELIVERED`/dll.), lalu menyimpannya ke Supabase tanpa menimpa pesanan yang sudah `verified` atau `cancelled`.

## 1. Tambahkan Environment Variable Server di Vercel
Di **Vercel → Project `gudangkita-verifikasi-pnqu` → Settings → Environment Variables** *(tanpa prefix `VITE_` — tipe **Secret**, hanya di server!)*:
- `SUPABASE_SERVICE_ROLE_KEY`: Secret key (`sb_secret_...`) dari Supabase dedicated GudangKita (`ocbcyhybuiirhjkwniqg` → Project Settings → API Keys)
- `CRON_SECRET`: string acak rahasia buatan sendiri (mis. minimal 48 karakter hex)
- `PUSAT_INTEGRASI_API_KEY`: API key read-only `/data/v1` dari Pusat Integrasi (`connections:read, seller:read`)

*(Pastikan juga `VITE_SUPABASE_URL` = `https://ocbcyhybuiirhjkwniqg.supabase.co` dan `VITE_SUPABASE_ANON_KEY` = `sb_publishable_...` bertipe **Config** di Vercel.)*

## 2. Jadwalkan Auto-Sync

### Opsi A — Dokploy Scheduled Tasks / VPS Crontab (Gratis, tiap 10 menit)
Di **Dokploy → Schedules** (atau `crontab -e` pada VPS):
- **Cron Expression:** `*/10 * * * *`
- **Command:**
```bash
curl -fsS --max-time 90 -H "Authorization: Bearer <CRON_SECRET>" https://gudangkita-verifikasi-pnqu.vercel.app/api/cron-sync
```

### Opsi B — Vercel Cron (di `vercel.json`)
- Paket **Hobby**: maksimal 1× per hari (mis. `"schedule": "0 1 * * *"`).
- Paket **Pro**: bisa tiap 10–15 menit (`"schedule": "*/10 * * * *"`).
```json
"crons": [{ "path": "/api/cron-sync", "schedule": "*/10 * * * *" }]
```

## 3. Uji Manual (Opsional)
Di Linux/macOS (di Windows PowerShell gunakan `curl.exe`):
```bash
curl -i -sS --max-time 90 -H "Authorization: Bearer <CRON_SECRET>" https://gudangkita-verifikasi-pnqu.vercel.app/api/cron-sync
```
Respons sukses:
```json
{ "ok": true, "from": "2026-12-21", "to": "2026-12-22", "saved": 120, "newItemsInserted": 15, "skippedLocked": 4, "skippedShipped": 210 }
```
