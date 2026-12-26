import { createClient } from '@supabase/supabase-js';

const BASE_URL = 'https://integrasi-pusat.vercel.app/data/v1';

interface ApiReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}

interface ApiRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiRes;
  json: (body: unknown) => void;
}

interface RawOrderItem {
  sku?: string;
  name?: string;
  variation?: string;
  qty?: number;
}

interface RawShopeeOrder {
  order_sn?: string;
  status?: string;
  buyer_username?: string | null;
  shipping_carrier?: string | null;
  tracking_number?: string | null;
  items?: RawOrderItem[] | null;
}

interface RawTiktokOrder {
  order_id?: string;
  status?: string;
  shipping_provider?: string | null;
  tracking_number?: string | null;
  items?: RawOrderItem[] | null;
}

const SKIP_SHIPPED_STATUSES = new Set([
  'UNPAID',
  'SHIPPED',
  'TO_CONFIRM_RECEIVE',
  'COMPLETED',
  'IN_TRANSIT',
  'DELIVERED',
  'TO_RETURN',
  'PARTIALLY_SHIPPING',
]);

function wibDateStr(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function getHeader(req: ApiReq, name: string): string {
  const raw = req.headers?.[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

function mapStatus(
  rawStatus: string | undefined,
  trackingNumber: string,
): 'unprocessed' | 'pending' | 'cancelled' | 'skip_shipped' {
  const upper = (rawStatus || '').trim().toUpperCase();
  if (upper.includes('CANCEL') || upper.includes('BATAL') || upper === 'FAILED' || upper === 'ERROR') {
    return 'cancelled';
  }
  if (SKIP_SHIPPED_STATUSES.has(upper)) {
    return 'skip_shipped';
  }
  if (upper === 'PROCESSED' || upper === 'AWAITING_COLLECTION') {
    return 'pending';
  }
  if (upper === 'ON_HOLD') {
    return 'unprocessed';
  }
  return trackingNumber.trim() ? 'pending' : 'unprocessed';
}

function normalizeItems(items: RawOrderItem[] | null | undefined) {
  const list = Array.isArray(items) ? items : [];
  return list.map((it, idx) => {
    const sku = (it.sku || `UNMAPPED-${idx + 1}`).trim().toUpperCase();
    const label = [it.name || sku, it.variation || ''].filter(Boolean).join(' — ');
    return {
      sku,
      productName: label,
      barcode: sku,
      requiredQty: Math.max(1, Number(it.qty) || 1),
    };
  });
}

async function fetchWithRetry(url: string, apiKey: string): Promise<Response> {
  const opts = { method: 'GET', headers: { 'x-api-key': apiKey, Accept: 'application/json' } };
  let res = await fetch(url, opts);
  if (res.status >= 500 && res.status <= 504) {
    await new Promise((r) => setTimeout(r, 1200));
    res = await fetch(url, opts);
  }
  return res;
}

async function fetchPlatformAll(
  basePath: string,
  from: string,
  to: string,
  apiKey: string,
  pageSize = 100,
  maxPages = 8,
): Promise<{ data: unknown[]; error: string | null }> {
  const collected: unknown[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * pageSize;
    const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=${pageSize}&offset=${offset}`;
    const res = await fetchWithRetry(`${BASE_URL}${basePath}?${qs}`, apiKey);
    if (!res.ok) {
      const errJson = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
      const detail = errJson?.error ? `${errJson.error}${errJson.code ? ` (${errJson.code})` : ''}` : `HTTP ${res.status}`;
      if (page === 0) {
        return { data: [], error: `${basePath}: ${detail}` };
      }
      return { data: collected, error: `${basePath} page ${page + 1}: ${detail}` };
    }
    const json = (await res.json().catch(() => null)) as { data?: unknown[]; total?: number } | null;
    const batch = Array.isArray(json?.data) ? json.data : [];
    const total = Number(json?.total ?? 0) || 0;
    collected.push(...batch);
    if (batch.length < pageSize || (total > 0 && collected.length >= total)) break;
  }
  return { data: collected, error: null };
}

export default async function handler(req: ApiReq, res: ApiRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Metode tidak diizinkan.' });
  }

  const cronSecret = process.env.CRON_SECRET?.trim() || '';
  if (!cronSecret) {
    return res.status(503).json({ error: 'Environment variable CRON_SECRET belum dipasang di server.' });
  }
  const authHeader = getHeader(req, 'authorization');
  if (authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized: CRON_SECRET tidak valid.' });
  }

  const piApiKey = process.env.PUSAT_INTEGRASI_API_KEY?.trim() || '';
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

  if (!piApiKey || !supabaseUrl || !serviceRoleKey) {
    return res.status(503).json({
      error: 'Env server belum lengkap: wajib PUSAT_INTEGRASI_API_KEY, SUPABASE_URL (atau VITE_SUPABASE_URL), dan SUPABASE_SERVICE_ROLE_KEY.',
    });
  }

  const from = wibDateStr(1); // kemarin s.d. hari ini (WIB)
  const to = wibDateStr(0);

  try {
    const [shopeeRes, tiktokRes] = await Promise.all([
      fetchPlatformAll('/seller/orders/shopee', from, to, piApiKey),
      fetchPlatformAll('/seller/orders/tiktok', from, to, piApiKey),
    ]);

    if (shopeeRes.error && tiktokRes.error) {
      console.error('[GudangKita Cron Sync] upstream error', {
        from,
        to,
        shopeeError: shopeeRes.error,
        tiktokError: tiktokRes.error,
      });
      return res.status(502).json({
        ok: false,
        error: `${shopeeRes.error} | ${tiktokRes.error}`,
      });
    }

    const shopeeRaw = shopeeRes.data;
    const tiktokRaw = tiktokRes.data;

    let skippedShipped = 0;
    const normalized: Array<{
      platform: 'shopee' | 'tiktok_shop';
      orderId: string;
      trackingNumber: string;
      expedisi: string;
      buyerName: string;
      status: 'unprocessed' | 'pending' | 'cancelled';
      items: ReturnType<typeof normalizeItems>;
    }> = [];

    for (const o of shopeeRaw as RawShopeeOrder[]) {
      const orderId = String(o.order_sn || '').trim();
      const tracking = String(o.tracking_number || '').trim();
      const status = mapStatus(o.status, tracking);
      if (status === 'skip_shipped' || !orderId) {
        if (status === 'skip_shipped') skippedShipped += 1;
        continue;
      }
      normalized.push({
        platform: 'shopee',
        orderId,
        trackingNumber: tracking,
        expedisi: o.shipping_carrier || '-',
        buyerName: o.buyer_username || 'Pembeli Shopee',
        status,
        items: normalizeItems(o.items),
      });
    }

    for (const o of tiktokRaw as RawTiktokOrder[]) {
      const orderId = String(o.order_id || '').trim();
      const tracking = String(o.tracking_number || '').trim();
      const status = mapStatus(o.status, tracking);
      if (status === 'skip_shipped' || !orderId) {
        if (status === 'skip_shipped') skippedShipped += 1;
        continue;
      }
      normalized.push({
        platform: 'tiktok_shop',
        orderId,
        trackingNumber: tracking,
        expedisi: o.shipping_provider || '-',
        buyerName: 'Pembeli TikTok',
        status,
        items: normalizeItems(o.items),
      });
    }

    // Deduplikasi batch
    const seen = new Set<string>();
    const deduped = normalized.filter((r) => {
      const k = `${r.platform}:${r.orderId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

    const { data: productsData } = await db.from('finished_products').select('id, sku, barcode');
    const prodByCode = new Map<string, { id: string; barcode: string }>();
    for (const p of productsData ?? []) {
      prodByCode.set(String(p.sku).toUpperCase(), { id: String(p.id), barcode: String(p.barcode) });
      prodByCode.set(String(p.barcode).toUpperCase(), { id: String(p.id), barcode: String(p.barcode) });
    }

    const orderIds = Array.from(new Set(deduped.map((o) => o.orderId)));
    const { data: existingRows } = await db
      .from('order_verifications')
      .select('id, platform, order_id, status')
      .in('order_id', orderIds);

    const existingMap = new Map<string, { id: string; status: string }>();
    for (const r of existingRows ?? []) {
      existingMap.set(`${r.platform}:${r.order_id}`, { id: String(r.id), status: String(r.status) });
    }

    let skippedLocked = 0;
    const toUpsert = deduped.filter((o) => {
      const ex = existingMap.get(`${o.platform}:${o.orderId}`);
      if (ex && (ex.status === 'verified' || ex.status === 'cancelled')) {
        skippedLocked += 1;
        return false;
      }
      return true;
    });

    if (toUpsert.length === 0) {
      const payload = {
        ok: true,
        from,
        to,
        saved: 0,
        newItemsInserted: 0,
        skippedLocked,
        skippedShipped,
        shopeeError: shopeeRes.error,
        tiktokError: tiktokRes.error,
      };
      console.info('[GudangKita Cron Sync]', payload);
      return res.status(200).json(payload);
    }

    const nowIso = new Date().toISOString();
    const { data: upsertedRows, error: upsertErr } = await db
      .from('order_verifications')
      .upsert(
        toUpsert.map((o) => ({
          platform: o.platform,
          order_id: o.orderId,
          tracking_number: o.trackingNumber || null,
          expedisi: o.expedisi,
          buyer_name: o.buyerName,
          status: o.status,
          source: 'pusat_integrasi_cron',
          updated_at: nowIso,
        })),
        { onConflict: 'platform,order_id' },
      )
      .select('id, platform, order_id');

    if (upsertErr) {
      return res.status(500).json({ ok: false, error: upsertErr.message });
    }

    const idByKey = new Map<string, string>();
    for (const r of upsertedRows ?? []) {
      idByKey.set(`${r.platform}:${r.order_id}`, String(r.id));
    }

    const itemPayload: Array<{
      verification_id: string;
      product_id: string | null;
      sku: string;
      product_name: string;
      barcode: string;
      required_qty: number;
      scanned_qty: number;
    }> = [];

    for (const o of toUpsert) {
      const key = `${o.platform}:${o.orderId}`;
      const vid = idByKey.get(key);
      if (!vid || existingMap.has(key)) continue;
      for (const it of o.items) {
        const hit = prodByCode.get(it.sku);
        itemPayload.push({
          verification_id: vid,
          product_id: hit?.id ?? null,
          sku: it.sku,
          product_name: it.productName,
          barcode: hit?.barcode ?? it.barcode,
          required_qty: it.requiredQty,
          scanned_qty: 0,
        });
      }
    }

    if (itemPayload.length > 0) {
      const { error: itemErr } = await db.from('order_verification_items').insert(itemPayload);
      if (itemErr) {
        return res.status(500).json({ ok: false, error: itemErr.message });
      }
    }

    const payload = {
      ok: true,
      from,
      to,
      saved: toUpsert.length,
      newItemsInserted: itemPayload.length,
      skippedLocked,
      skippedShipped,
      shopeeError: shopeeRes.error,
      tiktokError: tiktokRes.error,
    };
    console.info('[GudangKita Cron Sync]', payload);
    return res.status(200).json(payload);
  } catch (err) {
    console.error('[GudangKita Cron Sync] exception', err);
    return res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menjalankan auto-sync.',
    });
  }
}
