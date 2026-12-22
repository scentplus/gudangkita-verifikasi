# Auto-Sync Berkala (`/api/cron-sync`) — GudangKita Verifikasi

Endpoint `GET /api/cron-sync` menarik pesanan aktif **kemarin s.d. hari ini (WIB)** dari Pusat Integrasi (Shopee & TikTok Shop), memfilter status aktif ala BigSeller (`SKIPPED`: `SHIPPED`/`COMPLETED`/`DELIVERED`/dll.), lalu menyimpannya ke Supabase tanpa menimpa pesanan yang sudah `verified` atau `cancelled`.

## 1. Tambahkan Environment Variable Server di Vercel
Di **Vercel → Project `gudangkita-verifikasi` → Settings → Environment Variables** *(tanpa prefix `VITE_` — hanya di server!)*:
- `SUPABASE_SERVICE_ROLE_KEY`: Secret / `service_role` key dari Supabase (`rdozmxdcofkssvnabwta` → Project Settings → API)
- `CRON_SECRET`: string acak rahasia buatan sendiri (mis. minimal 32 karakter)

*(Pastikan `PUSAT_INTEGRASI_API_KEY` dan `VITE_SUPABASE_URL` sudah ada di Vercel.)*

## 2. Jadwalkan Auto-Sync

### Opsi A — Di VPS Sendiri (Gratis, bisa tiap 10 menit)
Tambahkan di `crontab -e`:
```bash
*/10 * * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" https://gudangkita-verifikasi-pnqu.vercel.app/api/cron-sync > /dev/null
```

### Opsi B — Vercel Cron (di `vercel.json`)
- Paket **Hobby**: maksimal 1× per hari (mis. `"schedule": "0 1 * * *"`).
- Paket **Pro**: bisa tiap 10–15 menit (`"schedule": "*/10 * * * *"`).
```json
"crons": [{ "path": "/api/cron-sync", "schedule": "*/10 * * * *" }]
```

## 3. Uji Manual (Opsional)
```bash
curl -s -H "Authorization: Bearer <CRON_SECRET>" https://gudangkita-verifikasi-pnqu.vercel.app/api/cron-sync
```
Respons sukses:
```json
{ "ok": true, "from": "2026-12-21", "to": "2026-12-22", "saved": 120, "newItemsInserted": 15, "skippedLocked": 4, "skippedShipped": 210 }
```
