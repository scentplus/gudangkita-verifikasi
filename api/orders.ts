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

function wibDateStr(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function getParam(req: ApiReq, key: string): string {
  const raw = req.query?.[key];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

const SKIP_SHIPPED_STATUSES = new Set([
  'SHIPPED',
  'TO_CONFIRM_RECEIVE',
  'COMPLETED',
  'IN_TRANSIT',
  'DELIVERED',
  'TO_RETURN',
  'PARTIALLY_SHIPPING',
]);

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
  if (upper === 'UNPAID' || upper === 'ON_HOLD') {
    return 'unprocessed';
  }
  if (!trackingNumber.trim()) {
    return 'unprocessed';
  }
  return 'pending';
}

function normalizeItems(orderKey: string, items: RawOrderItem[] | null | undefined) {
  const list = Array.isArray(items) ? items : [];
  return list.map((it, idx) => {
    const sku = (it.sku || `UNMAPPED-${idx + 1}`).trim().toUpperCase();
    const label = [it.name || sku, it.variation || ''].filter(Boolean).join(' — ');
    return {
      id: `pi-item-${orderKey}-${idx}`,
      productId: '',
      sku,
      productName: label,
      barcode: sku,
      requiredQty: Math.max(1, Number(it.qty) || 1),
      scannedQty: 0,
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
  pageSize: number,
  maxPages: number,
  apiKey: string,
): Promise<{ ok: boolean; status: number; data: unknown[]; total: number; truncated: boolean; error?: string }> {
  const collected: unknown[] = [];
  let total = 0;
  let truncated = false;

  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * pageSize;
    const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=${pageSize}&offset=${offset}`;
    const res = await fetchWithRetry(`${BASE_URL}${basePath}?${qs}`, apiKey);
    const json = (await res.json().catch(() => null)) as { data?: unknown[]; total?: number; error?: string } | null;
    if (!res.ok) {
      if (page === 0) {
        return {
          ok: false,
          status: res.status,
          data: [],
          total: 0,
          truncated: false,
          error: json?.error || `HTTP ${res.status}`,
        };
      }
      truncated = true;
      break;
    }

    const batch = Array.isArray(json?.data) ? json.data : [];
    total = Number(json?.total ?? total) || total;
    collected.push(...batch);

    if (batch.length < pageSize) break;
    if (total > 0 && collected.length >= total) break;
    if (page === maxPages - 1) truncated = true;
  }

  return { ok: true, status: 200, data: collected, total, truncated };
}

async function verifySupabaseUser(req: ApiReq): Promise<boolean> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const apiKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || !apiKey) return true; // skip only when Supabase isn't configured

  const rawAuth = req.headers?.['authorization'];
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] ?? '' : rawAuth ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;

  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`,
      },
    });
    return r.ok;
  } catch {
    return false;
  }
}

export default async function handler(req: ApiReq, res: ApiRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Metode tidak diizinkan. Endpoint ini read-only (GET).' });
  }

  const isAuthed = await verifySupabaseUser(req);
  if (!isAuthed) {
    return res.status(401).json({ error: 'Sesi tidak valid. Silakan login ulang sebagai admin.' });
  }

  const apiKey = process.env.PUSAT_INTEGRASI_API_KEY?.trim() || '';
  if (!apiKey) {
    return res.status(503).json({
      configured: false,
      error: 'Environment variable PUSAT_INTEGRASI_API_KEY belum dipasang di server.',
    });
  }

  const from = /^\d{4}-\d{2}-\d{2}$/.test(getParam(req, 'from')) ? getParam(req, 'from') : wibDateStr(2);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(getParam(req, 'to')) ? getParam(req, 'to') : wibDateStr(0);
  if (to < from) {
    return res.status(400).json({ configured: true, error: 'Tanggal akhir tidak boleh lebih kecil dari tanggal awal.' });
  }

  const pageSize = Math.min(Math.max(Number(getParam(req, 'limit')) || 100, 1), 100);
  const maxPages = Math.min(Math.max(Number(getParam(req, 'maxPages')) || 8, 1), 8);

  try {
    const [shopeeRes, tiktokRes] = await Promise.all([
      fetchPlatformAll('/seller/orders/shopee', from, to, pageSize, maxPages, apiKey),
      fetchPlatformAll('/seller/orders/tiktok', from, to, pageSize, maxPages, apiKey),
    ]);

    if (!shopeeRes.ok && !tiktokRes.ok) {
      return res.status(shopeeRes.status === 401 || tiktokRes.status === 401 ? 401 : 502).json({
        configured: true,
        error: `Gagal membaca Pusat Integrasi (Shopee: ${shopeeRes.error}, TikTok: ${tiktokRes.error})`,
      });
    }

    let skippedShipped = 0;

    const shopeeOrders = (shopeeRes.data as RawShopeeOrder[]).flatMap((o) => {
      const orderId = String(o.order_sn || '').trim();
      const tracking = String(o.tracking_number || '').trim();
      const status = mapStatus(o.status, tracking);
      if (status === 'skip_shipped') {
        skippedShipped += 1;
        return [];
      }
      return [{
        id: `pi-shopee-${orderId}`,
        trackingNumber: tracking,
        orderId,
        platform: 'shopee',
        expedisi: o.shipping_carrier || '-',
        buyerName: o.buyer_username || 'Pembeli Shopee',
        status,
        items: normalizeItems(`sp-${orderId}`, o.items),
      }];
    });

    const tiktokOrders = (tiktokRes.data as RawTiktokOrder[]).flatMap((o) => {
      const orderId = String(o.order_id || '').trim();
      const tracking = String(o.tracking_number || '').trim();
      const status = mapStatus(o.status, tracking);
      if (status === 'skip_shipped') {
        skippedShipped += 1;
        return [];
      }
      return [{
        id: `pi-tiktok-${orderId}`,
        trackingNumber: tracking,
        orderId,
        platform: 'tiktok_shop',
        expedisi: o.shipping_provider || '-',
        buyerName: 'Pembeli TikTok',
        status,
        items: normalizeItems(`tt-${orderId}`, o.items),
      }];
    });

    const rawMerged = [...shopeeOrders, ...tiktokOrders].filter((o) => o.orderId.length > 0);
    const seenKeys = new Set<string>();
    const merged = rawMerged.filter((o) => {
      const key = `${o.platform}:${o.orderId}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    return res.status(200).json({
      configured: true,
      orders: merged,
      meta: {
        from,
        to,
        shopeeCount: shopeeOrders.length,
        tiktokCount: tiktokOrders.length,
        skippedShipped,
        shopeeTotal: shopeeRes.total,
        tiktokTotal: tiktokRes.total,
        truncated: shopeeRes.truncated || tiktokRes.truncated,
        shopeeError: shopeeRes.ok ? null : shopeeRes.error,
        tiktokError: tiktokRes.ok ? null : tiktokRes.error,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kesalahan jaringan ke Pusat Integrasi';
    return res.status(502).json({ configured: true, error: message });
  }
}
