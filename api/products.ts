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

interface RawShopeeProduct {
  item_id?: string | number;
  sku?: string | null;
  name?: string | null;
  status?: string | null;
  stock?: number | null;
}

interface RawTiktokProduct {
  product_id?: string | number;
  title?: string | null;
  sku?: string | null;
  status?: string | null;
  stock?: number | null;
}

function getParam(req: ApiReq, key: string): string {
  const raw = req.query?.[key];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

async function fetchPlatform(path: string, apiKey: string): Promise<{ ok: boolean; status: number; data: unknown[]; error?: string }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      Accept: 'application/json',
    },
  });
  const json = (await res.json().catch(() => null)) as { data?: unknown[]; error?: string } | null;
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      data: [],
      error: json?.error || `HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    status: res.status,
    data: Array.isArray(json?.data) ? json.data : [],
  };
}

async function verifySupabaseUser(req: ApiReq): Promise<boolean> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const apiKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || !apiKey) return true;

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

  const limitNum = Math.min(Math.max(Number(getParam(req, 'limit')) || 100, 1), 200);
  const qs = `limit=${limitNum}`;

  try {
    const [shopeeRes, tiktokRes] = await Promise.all([
      fetchPlatform(`/seller/products/shopee?${qs}`, apiKey),
      fetchPlatform(`/seller/products/tiktok?${qs}`, apiKey),
    ]);

    if (!shopeeRes.ok && !tiktokRes.ok) {
      return res.status(shopeeRes.status === 401 || tiktokRes.status === 401 ? 401 : 502).json({
        configured: true,
        error: `Gagal membaca produk Pusat Integrasi (Shopee: ${shopeeRes.error}, TikTok: ${tiktokRes.error})`,
      });
    }

    const bySku = new Map<string, { sku: string; name: string; variant: string; barcode: string; stock: number }>();

    const upsertRow = (rawSku: string | null | undefined, fallbackId: string, rawName: string | null | undefined, rawStock: number | null | undefined, platformLabel: string) => {
      const sku = (rawSku || fallbackId).trim().toUpperCase();
      if (!sku) return;
      const name = (rawName || sku).trim();
      const stock = Math.max(0, Math.floor(Number(rawStock) || 0));
      const existing = bySku.get(sku);
      if (!existing) {
        bySku.set(sku, {
          sku,
          name,
          variant: platformLabel,
          barcode: sku,
          stock,
        });
      } else if (stock > existing.stock) {
        existing.stock = stock;
      }
    };

    for (const p of shopeeRes.data as RawShopeeProduct[]) {
      upsertRow(p.sku, p.item_id ? `SP-${p.item_id}` : '', p.name, p.stock, 'Shopee');
    }
    for (const p of tiktokRes.data as RawTiktokProduct[]) {
      upsertRow(p.sku, p.product_id ? `TT-${p.product_id}` : '', p.title, p.stock, 'TikTok Shop');
    }

    return res.status(200).json({
      configured: true,
      products: Array.from(bySku.values()),
      meta: {
        shopeeCount: shopeeRes.data.length,
        tiktokCount: tiktokRes.data.length,
        uniqueSkuCount: bySku.size,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kesalahan jaringan ke Pusat Integrasi';
    return res.status(502).json({ configured: true, error: message });
  }
}
