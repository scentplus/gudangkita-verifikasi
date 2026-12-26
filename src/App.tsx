import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  PackageCheck,
  Boxes,
  ClipboardList,
  ListChecks,
  Volume2,
  VolumeX,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  RotateCcw,
  Download,
  Plus,
  Search,
  UserCheck,
  LogOut,
  Warehouse,
  RefreshCw,
  Upload,
  Layers,
  Trash2,
  Printer,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import type { AppState, BundleComponent, OrderVerification, VerificationStatus } from './types/verification';
import { createInitialState, loadState, saveState, STORAGE_KEY } from './data/seedData';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  fetchCloudState,
  syncCompleteVerification,
  syncDeleteBundleComponent,
  syncInsertProduct,
  syncItemScanProgress,
  syncUpsertBundleComponent,
  syncUpsertOrdersToCloud,
  syncUpsertProductsBulk,
  syncUpdateProductStock,
} from './services/verificationStore';
import { buildProductCsvTemplate, parseProductCsv } from './utils/productCsv';
import {
  fetchOrdersFromPusatIntegrasi,
  fetchProductsFromPusatIntegrasi,
} from './services/pusatIntegrasi';
import { playFeedback, unlockAudio } from './utils/scanAudio';
import {
  LoginPage,
  type AuthSession,
  loadAuthSession,
  touchAuthSession,
  clearAuthSession,
} from './components/LoginPage';
import { TablePagination } from './components/TablePagination';

type ActiveTab = 'verify' | 'orders' | 'stock' | 'audit';
type StockSubTab = 'sku' | 'bundle' | 'mutations';

const PLATFORM_LABEL: Record<string, string> = {
  shopee: 'Shopee',
  tiktok_shop: 'TikTok Shop',
  tokopedia: 'Tokopedia',
  lazada: 'Lazada',
  whatsapp: 'WhatsApp',
};

const STATUS_META: Record<VerificationStatus, { label: string; badge: string; dot: string }> = {
  unprocessed: {
    label: 'Belum Diproses',
    badge: 'bg-zinc-100 text-zinc-700 border-zinc-200',
    dot: 'bg-zinc-400',
  },
  pending: {
    label: 'Siap Verifikasi',
    badge: 'bg-amber-50 text-amber-800 border-amber-200/80',
    dot: 'bg-amber-500',
  },
  verified: {
    label: 'Terverifikasi',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    dot: 'bg-emerald-500',
  },
  cancelled: {
    label: 'Dibatalkan',
    badge: 'bg-rose-50 text-rose-700 border-rose-200/80',
    dot: 'bg-rose-500',
  },
};

function nowWibLabel(): string {
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date()) + ' WIB'
  );
}

function wibYmd(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

const ID_MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  mei: '05',
  may: '05',
  jun: '06',
  jul: '07',
  agu: '08',
  aug: '08',
  sep: '09',
  okt: '10',
  oct: '10',
  nov: '11',
  des: '12',
  dec: '12',
};

function orderAuditWibKey(order: OrderVerification): string | null {
  if (order.verifiedAtIso) {
    const dt = new Date(order.verifiedAtIso);
    if (!Number.isNaN(dt.getTime())) {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Jakarta',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
          .formatToParts(dt)
          .map((p) => [p.type, p.value]),
      );
      const hh = parts.hour === '24' ? '00' : parts.hour;
      return `${parts.year}-${parts.month}-${parts.day} ${hh}:${parts.minute}`;
    }
  }
  if (order.verifiedAt) {
    const m = order.verifiedAt
      .toLowerCase()
      .match(/(\d{1,2})\s+([a-z]{3})\s+(\d{4})[,\s]+(\d{2})[.:](\d{2})/);
    if (m) {
      const mo = ID_MONTH_MAP[m[2]];
      if (mo) return `${m[3]}-${mo}-${m[1].padStart(2, '0')} ${m[4]}:${m[5]}`;
    }
  }
  return null;
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => loadAuthSession());
  const [state, setState] = useState<AppState>(() => loadState());
  const [activeTab, setActiveTab] = useState<ActiveTab>('verify');
  const [adminName, setAdminName] = useState<string>(() => localStorage.getItem('gk_admin_name') || 'Admin Sinta');
  const [soundOn, setSoundOn] = useState<boolean>(() => localStorage.getItem('gk_sound_on') !== '0');

  // Layar Verifikasi
  const [trackingInput, setTrackingInput] = useState('');
  const [productInput, setProductInput] = useState('');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  // Filter Daftar Pesanan, Stok & Audit + Pagination
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | VerificationStatus>('pending');
  const [orderPlatformFilter, setOrderPlatformFilter] = useState<string>('all');
  const [orderExpedisiFilter, setOrderExpedisiFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(25);

  const [stockSubTab, setStockSubTab] = useState<StockSubTab>('sku');
  const [stockSearch, setStockSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'allocated' | 'shortage'>('all');
  const [stockPage, setStockPage] = useState(1);
  const [stockPageSize, setStockPageSize] = useState(25);
  const [showAddSkuForm, setShowAddSkuForm] = useState(false);
  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [editingStockVal, setEditingStockVal] = useState('');
  const [savingStock, setSavingStock] = useState(false);

  const [bundlePage, setBundlePage] = useState(1);
  const [bundlePageSize, setBundlePageSize] = useState(25);

  const [mutationSearch, setMutationSearch] = useState('');
  const [mutationPage, setMutationPage] = useState(1);
  const [mutationPageSize, setMutationPageSize] = useState(25);

  const [auditPlatformFilter, setAuditPlatformFilter] = useState<string>('all');
  const [auditExpedisiFilter, setAuditExpedisiFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFromDate, setAuditFromDate] = useState<string>(() => wibYmd(0));
  const [auditFromTime, setAuditFromTime] = useState<string>('');
  const [auditToDate, setAuditToDate] = useState<string>(() => wibYmd(0));
  const [auditToTime, setAuditToTime] = useState<string>('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(25);

  const [syncFromDate, setSyncFromDate] = useState<string>(() => wibYmd(2));
  const [syncToDate, setSyncToDate] = useState<string>(() => wibYmd(0));
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [refreshingCloud, setRefreshingCloud] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleRefreshCloud = async () => {
    if (!isSupabaseConfigured) return;
    setRefreshingCloud(true);
    const refreshed = await fetchCloudState();
    setRefreshingCloud(false);
    if (refreshed) {
      setState(refreshed);
      setSyncNotice({
        kind: 'ok',
        text: `Data disegarkan dari database (${refreshed.orders.length} pesanan, update terakhir ${refreshed.lastSyncedAt || nowWibLabel()}).`,
      });
    } else {
      setSyncNotice({ kind: 'err', text: 'Gagal menyegarkan data dari Supabase.' });
    }
  };

  const handleSyncOrders = async () => {
    setSyncingOrders(true);
    setSyncNotice(null);
    const result = await fetchOrdersFromPusatIntegrasi({
      from: syncFromDate,
      to: syncToDate,
      limit: 200,
    });
    if (!result.ok) {
      setSyncingOrders(false);
      setSyncNotice({ kind: 'err', text: result.error });
      return;
    }
    const { orders: incoming, meta } = result.data;
    const shippedNote =
      (meta.skippedShipped ?? 0) > 0
        ? `, ${meta.skippedShipped} sudah terkirim/selesai dilewati`
        : '';
    const truncNote = meta.truncated
      ? ' (sebagian halaman terpotong — persempit rentang tanggal)'
      : '';
    const errNote = [
      meta.shopeeError ? `Shopee error: ${meta.shopeeError}` : '',
      meta.tiktokError ? `TikTok error: ${meta.tiktokError}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const errSuffix = errNote ? ` [${errNote}]` : '';

    let cloudNote = '';
    if (isSupabaseConfigured) {
      const cloudRes = await syncUpsertOrdersToCloud(incoming, state.products);
      if (cloudRes.ok) {
        const refreshed = await fetchCloudState();
        if (refreshed) {
          setState(refreshed);
          setSyncingOrders(false);
          setSyncNotice({
            kind: errNote ? 'err' : 'ok',
            text: `Sinkronisasi & simpan ke Supabase selesai (${meta.from} s.d. ${meta.to}): Shopee ${meta.shopeeCount}, TikTok ${meta.tiktokCount} (${cloudRes.saved} tersimpan, ${cloudRes.skippedLocked} final dilewati${shippedNote}).${truncNote}${errSuffix}`,
          });
          return;
        }
        cloudNote = ` Tersimpan di Supabase (${cloudRes.saved} baris).`;
      } else {
        setSyncingOrders(false);
        setSyncNotice({
          kind: 'err',
          text: `Pesanan berhasil ditarik, tetapi gagal simpan ke Supabase: ${cloudRes.error}`,
        });
        return;
      }
    }

    setSyncingOrders(false);
    setState((prev) => {
      const productByCode = new Map<string, (typeof prev.products)[number]>();
      for (const p of prev.products) {
        productByCode.set(p.sku.toUpperCase(), p);
        productByCode.set(p.barcode.toUpperCase(), p);
      }
      const matchItems = (items: OrderVerification['items']) =>
        items.map((it) => {
          const hit = productByCode.get(it.sku.toUpperCase()) || productByCode.get(it.barcode.toUpperCase());
          return hit ? { ...it, productId: hit.id, barcode: hit.barcode } : it;
        });

      const existingByOrderId = new Map(prev.orders.map((o) => [`${o.platform}:${o.orderId}`, o]));
      const nextOrders = [...prev.orders];
      let added = 0;
      let updated = 0;
      for (const row of incoming) {
        const key = `${row.platform}:${row.orderId}`;
        const existing = existingByOrderId.get(key);
        const mappedItems = matchItems(row.items);
        if (!existing) {
          nextOrders.unshift({ ...row, items: mappedItems });
          added += 1;
        } else if (existing.status !== 'verified' && existing.status !== 'cancelled') {
          const idx = nextOrders.findIndex((o) => o.id === existing.id);
          if (idx !== -1) {
            nextOrders[idx] = {
              ...existing,
              trackingNumber: row.trackingNumber || existing.trackingNumber,
              expedisi: row.expedisi !== '-' ? row.expedisi : existing.expedisi,
              status: row.status,
              items: existing.items.length > 0 ? matchItems(existing.items) : mappedItems,
            };
            updated += 1;
          }
        }
      }
      setSyncNotice({
        kind: 'ok',
        text: `Sinkronisasi selesai (${meta.from} s.d. ${meta.to}): Shopee ${meta.shopeeCount}, TikTok ${meta.tiktokCount} (${added} baru, ${updated} diperbarui).${cloudNote}`,
      });
      return { ...prev, orders: nextOrders };
    });
  };

  // Form tambah produk jadi (barcode/QR produk = SKU)
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newStock, setNewStock] = useState('50');
  const [importingCsv, setImportingCsv] = useState(false);
  const [syncingProducts, setSyncingProducts] = useState(false);
  const [csvNotice, setCsvNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const handleSyncProductsFromPI = async () => {
    setSyncingProducts(true);
    setCsvNotice(null);
    const result = await fetchProductsFromPusatIntegrasi(100);
    if (!result.ok) {
      setSyncingProducts(false);
      setCsvNotice({ kind: 'err', text: result.error });
      return;
    }

    const { products: incoming, meta } = result.data;
    const existingSkus = new Set(state.products.map((p) => p.sku.toUpperCase()));
    const onlyNew = incoming.filter((r) => !existingSkus.has(r.sku.toUpperCase()));

    if (onlyNew.length === 0) {
      setSyncingProducts(false);
      setCsvNotice({
        kind: 'ok',
        text: `Semua ${meta.uniqueSkuCount} SKU dari Pusat Integrasi sudah ada di Stok Alokasi Pesanan (stok & barcode fisik tidak ditimpa).`,
      });
      return;
    }

    if (isSupabaseConfigured) {
      const saveRes = await syncUpsertProductsBulk(onlyNew);
      if (!saveRes.ok) {
        setSyncingProducts(false);
        setCsvNotice({ kind: 'err', text: `SKU ditarik tetapi gagal simpan ke Supabase: ${saveRes.error}` });
        return;
      }
      const refreshed = await fetchCloudState();
      if (refreshed) {
        setState(refreshed);
        setSyncingProducts(false);
        setCsvNotice({
          kind: 'ok',
          text: `${onlyNew.length} SKU baru ditarik dari Pusat Integrasi (Shopee ${meta.shopeeCount}, TikTok ${meta.tiktokCount}) & disimpan ke Supabase.`,
        });
        return;
      }
    }

    setState((prev) => ({
      ...prev,
      products: [
        ...onlyNew.map((r) => ({
          id: `prod-pi-${Date.now()}-${r.sku}`,
          sku: r.sku,
          name: r.name,
          variant: r.variant,
          barcode: r.barcode,
          stock: r.stock,
          initialStock: r.stock,
        })),
        ...prev.products,
      ],
    }));
    setSyncingProducts(false);
    setCsvNotice({
      kind: 'ok',
      text: `${onlyNew.length} SKU baru ditarik dari Pusat Integrasi (Shopee ${meta.shopeeCount}, TikTok ${meta.tiktokCount}).`,
    });
  };

  const handleDownloadProductTemplate = () => {
    const blob = new Blob([buildProductCsvTemplate()], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'template-stok-alokasi-gudangkita.csv';
    a.click();
  };

  const handleImportProductsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingCsv(true);
    setCsvNotice(null);
    const text = await file.text();
    const { rows, errors } = parseProductCsv(text);

    if (rows.length === 0) {
      setImportingCsv(false);
      setCsvNotice({ kind: 'err', text: errors[0] || 'Tidak ada baris valid untuk diimpor.' });
      return;
    }

    if (isSupabaseConfigured) {
      const res = await syncUpsertProductsBulk(rows);
      if (!res.ok) {
        setImportingCsv(false);
        setCsvNotice({ kind: 'err', text: `Gagal simpan CSV ke Supabase: ${res.error}` });
        return;
      }
      const refreshed = await fetchCloudState();
      if (refreshed) {
        setState(refreshed);
        setImportingCsv(false);
        const skipMsg = errors.length > 0 ? ` (${errors.length} baris dilewati)` : '';
        setCsvNotice({
          kind: 'ok',
          text: `${res.count} SKU berhasil diimpor & disimpan ke Supabase${skipMsg}.`,
        });
        return;
      }
    }

    setState((prev) => {
      const map = new Map(prev.products.map((p) => [p.sku.toUpperCase(), p]));
      for (const r of rows) {
        const existing = map.get(r.sku);
        if (existing) {
          map.set(r.sku, { ...existing, name: r.name, variant: r.variant, barcode: r.barcode, stock: r.stock });
        } else {
          map.set(r.sku, {
            id: `prod-csv-${Date.now()}-${r.sku}`,
            sku: r.sku,
            name: r.name,
            variant: r.variant,
            barcode: r.barcode,
            stock: r.stock,
            initialStock: r.stock,
          });
        }
      }
      return { ...prev, products: Array.from(map.values()) };
    });
    setImportingCsv(false);
    const skipMsg = errors.length > 0 ? ` (${errors.length} baris dilewati)` : '';
    setCsvNotice({ kind: 'ok', text: `${rows.length} SKU berhasil diimpor${skipMsg}.` });
  };

  const trackingRef = useRef<HTMLInputElement>(null);
  const productRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (!isSupabaseConfigured || !session) return;
    let active = true;
    const init = async () => {
      if (supabase && session.mode === 'supabase') {
        const { data } = await supabase.auth.getSession();
        if (!data.session && active) {
          clearAuthSession();
          setSession(null);
          return;
        }
      }
      const cloud = await fetchCloudState();
      if (active && cloud && (cloud.products.length > 0 || cloud.orders.length > 0)) {
        setState(cloud);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [session]);

  useEffect(() => {
    localStorage.setItem('gk_admin_name', adminName);
  }, [adminName]);

  useEffect(() => {
    if (!session) return;
    const onActivity = () => {
      if (!touchAuthSession()) setSession(null);
    };
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const timer = window.setInterval(() => {
      if (!loadAuthSession()) setSession(null);
    }, 30_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      window.clearInterval(timer);
    };
  }, [session]);

  const activeOrder: OrderVerification | null = useMemo(
    () => state.orders.find((o) => o.id === activeOrderId) ?? null,
    [state.orders, activeOrderId],
  );

  const stats = useMemo(() => {
    const unprocessed = state.orders.filter((o) => o.status === 'unprocessed').length;
    const pending = state.orders.filter((o) => o.status === 'pending').length;
    const verified = state.orders.filter((o) => o.status === 'verified').length;
    const cancelled = state.orders.filter((o) => o.status === 'cancelled').length;
    const totalStock = state.products.reduce((acc, p) => acc + p.stock, 0);
    return { unprocessed, pending, verified, cancelled, totalStock };
  }, [state]);

  const pendingQueue = useMemo(
    () => state.orders.filter((o) => o.status === 'pending'),
    [state.orders],
  );

  // Form mapping SKU bundling
  const [bundleSkuInput, setBundleSkuInput] = useState('');
  const [bundleCompId, setBundleCompId] = useState('');
  const [bundleQtyInput, setBundleQtyInput] = useState('1');
  const [bundleNotice, setBundleNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleAddBundleComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    const bSku = bundleSkuInput.trim().toUpperCase();
    const compId = bundleCompId;
    const qty = Math.max(1, parseInt(bundleQtyInput, 10) || 1);
    if (!bSku || !compId) return;
    setBundleNotice(null);

    if (isSupabaseConfigured) {
      const res = await syncUpsertBundleComponent({
        bundleSku: bSku,
        componentProductId: compId,
        qtyPerBundle: qty,
      });
      if (!res.ok) {
        setBundleNotice({ kind: 'err', text: `Gagal simpan mapping ke Supabase: ${res.error}` });
        return;
      }
      const refreshed = await fetchCloudState();
      if (refreshed) {
        setState(refreshed);
        setBundleCompId('');
        setBundleQtyInput('1');
        setBundleNotice({ kind: 'ok', text: `Resep bundling "${bSku}" tersimpan ke Supabase.` });
        return;
      }
    }

    setState((prev) => {
      const list = prev.bundles ?? [];
      const existingIdx = list.findIndex(
        (b) => b.bundleSku.toUpperCase() === bSku && b.componentProductId === compId,
      );
      let next: BundleComponent[];
      if (existingIdx !== -1) {
        next = list.map((b, i) => (i === existingIdx ? { ...b, qtyPerBundle: qty } : b));
      } else {
        next = [
          ...list,
          { id: `bc-${Date.now()}`, bundleSku: bSku, componentProductId: compId, qtyPerBundle: qty },
        ];
      }
      return { ...prev, bundles: next };
    });
    setBundleCompId('');
    setBundleQtyInput('1');
    setBundleNotice({ kind: 'ok', text: `Resep bundling "${bSku}" ditambahkan.` });
  };

  const handleDeleteBundleComponent = async (bc: BundleComponent) => {
    setBundleNotice(null);
    if (isSupabaseConfigured) {
      const res = await syncDeleteBundleComponent(bc.id);
      if (!res.ok) {
        setBundleNotice({ kind: 'err', text: `Gagal menghapus mapping: ${res.error}` });
        return;
      }
    }
    setState((prev) => ({
      ...prev,
      bundles: (prev.bundles ?? []).filter((b) => b.id !== bc.id),
    }));
  };

  // Alokasi stok 3 kolom ala BigSeller (termasuk ekspansi bundling):
  // Fisik (On-hand) = p.stock | Dialokasikan (Locked) = pesanan aktif | Tersedia = Fisik - Dialokasikan
  const allocatedStock = useMemo(() => {
    const byId = new Map<string, number>();
    const codeToId = new Map<string, string>();
    for (const p of state.products) {
      codeToId.set(p.sku.toUpperCase(), p.id);
      codeToId.set(p.barcode.toUpperCase(), p.id);
    }
    const bundleMap = new Map<string, BundleComponent[]>();
    for (const bc of state.bundles ?? []) {
      const key = bc.bundleSku.toUpperCase();
      const arr = bundleMap.get(key) ?? [];
      arr.push(bc);
      bundleMap.set(key, arr);
    }
    for (const o of state.orders) {
      if (o.status !== 'unprocessed' && o.status !== 'pending') continue;
      for (const it of o.items) {
        const bComps = bundleMap.get(it.sku.toUpperCase());
        if (bComps && bComps.length > 0) {
          for (const bc of bComps) {
            const qty = Math.max(0, it.requiredQty * bc.qtyPerBundle);
            byId.set(bc.componentProductId, (byId.get(bc.componentProductId) ?? 0) + qty);
          }
          continue;
        }
        const pid =
          (it.productId && state.products.some((p) => p.id === it.productId) ? it.productId : '') ||
          codeToId.get(it.sku.toUpperCase()) ||
          codeToId.get(it.barcode.toUpperCase()) ||
          '';
        if (!pid) continue;
        byId.set(pid, (byId.get(pid) ?? 0) + Math.max(0, it.requiredQty));
      }
    }
    let totalAllocated = 0;
    let totalAvailable = 0;
    for (const p of state.products) {
      const locked = byId.get(p.id) ?? 0;
      totalAllocated += locked;
      totalAvailable += Math.max(0, p.stock - locked);
    }
    return { byId, totalAllocated, totalAvailable };
  }, [state.orders, state.products, state.bundles]);

  const expedisiOptions = useMemo(() => {
    const set = new Set<string>();
    for (const o of state.orders) {
      const exp = (o.expedisi || '').trim();
      if (exp && exp !== '-') set.add(exp);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [state.orders]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return state.orders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (orderPlatformFilter !== 'all' && o.platform !== orderPlatformFilter) return false;
      if (orderExpedisiFilter !== 'all' && (o.expedisi || '-') !== orderExpedisiFilter) return false;
      if (!q) return true;
      return (
        o.trackingNumber.toLowerCase().includes(q) ||
        o.orderId.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        (o.verifiedBy || '').toLowerCase().includes(q)
      );
    });
  }, [state.orders, orderStatusFilter, orderPlatformFilter, orderExpedisiFilter, orderSearch]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    const startKey = auditFromDate ? `${auditFromDate} ${auditFromTime || '00:00'}` : '';
    const endKey = auditToDate ? `${auditToDate} ${auditToTime || '23:59'}` : '';
    return state.orders.filter((o) => {
      if (o.status !== 'verified' && o.status !== 'cancelled') return false;
      if (auditPlatformFilter !== 'all' && o.platform !== auditPlatformFilter) return false;
      if (auditExpedisiFilter !== 'all' && (o.expedisi || '-') !== auditExpedisiFilter) return false;
      if (startKey || endKey) {
        const key = orderAuditWibKey(o);
        if (!key) return false;
        if (startKey && key < startKey) return false;
        if (endKey && key > endKey) return false;
      }
      if (!q) return true;
      return (
        o.trackingNumber.toLowerCase().includes(q) ||
        o.orderId.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        (o.verifiedBy || '').toLowerCase().includes(q)
      );
    });
  }, [
    state.orders,
    auditPlatformFilter,
    auditExpedisiFilter,
    auditSearch,
    auditFromDate,
    auditFromTime,
    auditToDate,
    auditToTime,
  ]);

  const auditWindowLabel = useMemo(() => {
    const today = wibYmd(0);
    const yesterday = wibYmd(1);
    if (!auditFromDate && !auditToDate) return 'Semua tanggal';
    if (auditFromDate === today && auditToDate === today && !auditFromTime && !auditToTime) {
      return `Hari ini (${today})`;
    }
    if (auditFromDate === yesterday && auditToDate === today && auditFromTime === '14:01' && auditToTime === '14:00') {
      return `Shift cut-off (${yesterday} 14:01 – ${today} 14:00)`;
    }
    const left = auditFromDate ? `${auditFromDate}${auditFromTime ? ` ${auditFromTime}` : ''}` : 'Awal';
    const right = auditToDate ? `${auditToDate}${auditToTime ? ` ${auditToTime}` : ''}` : 'Sekarang';
    return `${left} s.d. ${right} WIB`;
  }, [auditFromDate, auditFromTime, auditToDate, auditToTime]);

  const manifestStats = useMemo(() => {
    const verifiedRows = filteredAudit.filter((o) => o.status === 'verified');
    const totalPackages = verifiedRows.length;
    const totalUnits = verifiedRows.reduce(
      (sum, o) => sum + o.items.reduce((s, it) => s + Math.max(0, it.requiredQty), 0),
      0,
    );
    return { totalPackages, totalUnits };
  }, [filteredAudit]);

  const printableManifest = useMemo(
    () => filteredAudit.filter((o) => o.status === 'verified'),
    [filteredAudit],
  );

  const filteredProducts = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return state.products.filter((p) => {
      const locked = allocatedStock.byId.get(p.id) ?? 0;
      const available = p.stock - locked;
      if (stockFilter === 'allocated' && locked <= 0) return false;
      if (stockFilter === 'shortage' && available >= 0) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [state.products, allocatedStock.byId, stockSearch, stockFilter]);

  const filteredMutations = useMemo(() => {
    const q = mutationSearch.trim().toLowerCase();
    if (!q) return state.mutations;
    return state.mutations.filter(
      (m) =>
        m.sku.toLowerCase().includes(q) ||
        m.productName.toLowerCase().includes(q) ||
        (m.referenceTracking || '').toLowerCase().includes(q) ||
        (m.adminName || '').toLowerCase().includes(q) ||
        (m.note || '').toLowerCase().includes(q),
    );
  }, [state.mutations, mutationSearch]);

  const verifiedOrdersList = useMemo(
    () => state.orders.filter((o) => o.status === 'verified'),
    [state.orders],
  );

  useEffect(() => {
    setOrderPage(1);
  }, [orderStatusFilter, orderPlatformFilter, orderExpedisiFilter, orderSearch]);

  useEffect(() => {
    setStockPage(1);
  }, [stockSearch, stockFilter]);

  useEffect(() => {
    setMutationPage(1);
  }, [mutationSearch]);

  useEffect(() => {
    setAuditPage(1);
  }, [auditPlatformFilter, auditExpedisiFilter, auditSearch, auditFromDate, auditFromTime, auditToDate, auditToTime]);

  const paginatedOrders = useMemo(() => {
    const start = (orderPage - 1) * orderPageSize;
    return filteredOrders.slice(start, start + orderPageSize);
  }, [filteredOrders, orderPage, orderPageSize]);

  const paginatedProducts = useMemo(() => {
    const start = (stockPage - 1) * stockPageSize;
    return filteredProducts.slice(start, start + stockPageSize);
  }, [filteredProducts, stockPage, stockPageSize]);

  const paginatedBundles = useMemo(() => {
    const list = state.bundles ?? [];
    const start = (bundlePage - 1) * bundlePageSize;
    return list.slice(start, start + bundlePageSize);
  }, [state.bundles, bundlePage, bundlePageSize]);

  const paginatedMutations = useMemo(() => {
    const start = (mutationPage - 1) * mutationPageSize;
    return filteredMutations.slice(start, start + mutationPageSize);
  }, [filteredMutations, mutationPage, mutationPageSize]);

  const paginatedAudit = useMemo(() => {
    const start = (auditPage - 1) * auditPageSize;
    return filteredAudit.slice(start, start + auditPageSize);
  }, [filteredAudit, auditPage, auditPageSize]);

  const handleLogout = () => {
    clearAuthSession();
    setSession(null);
  };

  const handleToggleSound = () => {
    unlockAudio();
    setSoundOn((prev) => {
      const next = !prev;
      localStorage.setItem('gk_sound_on', next ? '1' : '0');
      return next;
    });
  };

  const handleResetDemo = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(createInitialState());
    setActiveOrderId(null);
    setTrackingInput('');
    setProductInput('');
    setBanner({ kind: 'info', text: 'Data uji coba berhasil dikembalikan ke kondisi awal.' });
  };

  const openOrderByTracking = (rawCode: string) => {
    unlockAudio();
    const code = rawCode.trim().toUpperCase();
    if (!code) return;

    const found = state.orders.find(
      (o) =>
        (o.trackingNumber && o.trackingNumber.toUpperCase() === code) ||
        o.orderId.toUpperCase() === code,
    );
    setTrackingInput('');
    setActiveTab('verify');

    if (!found) {
      playFeedback('error', soundOn);
      setActiveOrderId(null);
      setBanner({ kind: 'err', text: `Resi "${code}" tidak ditemukan di daftar pesanan Pusat Integrasi.` });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'unprocessed') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `Pesanan ${found.orderId} belum diproses dan belum memiliki nomor resi`,
      });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'cancelled') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `Pesanan ${found.trackingNumber} (${found.buyerName}) sudah dibatalkan pembeli — jangan diproses`,
      });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'verified') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `Resi ${found.trackingNumber} sudah terverifikasi oleh ${found.verifiedBy} (${found.verifiedAt})`,
      });
      trackingRef.current?.focus();
      return;
    }

    playFeedback('step', soundOn);
    setActiveOrderId(found.id);
    setBanner({
      kind: 'info',
      text: `Resi ${found.trackingNumber} aktif — scan SKU atau QR produk satu per satu`,
    });
    setTimeout(() => productRef.current?.focus(), 40);
  };

  const completeOrder = (order: OrderVerification, isOverride = false, reason = '') => {
    const timestamp = nowWibLabel();
    const pic = adminName.trim() || 'Admin';

    setState((prev) => {
      const bundleMap = new Map<string, BundleComponent[]>();
      for (const bc of prev.bundles ?? []) {
        const key = bc.bundleSku.toUpperCase();
        const arr = bundleMap.get(key) ?? [];
        arr.push(bc);
        bundleMap.set(key, arr);
      }
      const deductByProdId = new Map<string, number>();
      const newMutations: AppState['mutations'] = [];

      for (const it of order.items) {
        const comps = bundleMap.get(it.sku.toUpperCase());
        if (comps && comps.length > 0) {
          for (const bc of comps) {
            const qty = Math.max(1, it.requiredQty * bc.qtyPerBundle);
            deductByProdId.set(bc.componentProductId, (deductByProdId.get(bc.componentProductId) ?? 0) + qty);
            const compProd = prev.products.find((p) => p.id === bc.componentProductId);
            newMutations.push({
              id: `mut-${Date.now()}-${it.id}-${bc.id}`,
              productId: bc.componentProductId,
              sku: compProd?.sku || it.sku,
              productName: compProd?.name || it.productName,
              type: 'keluar' as const,
              quantity: qty,
              referenceTracking: order.trackingNumber,
              referenceOrderId: order.orderId,
              adminName: pic,
              note: isOverride
                ? `Override Bundling (${it.sku}): ${reason}`
                : `Verifikasi Bundling (${it.sku})`,
              createdAt: timestamp,
            });
          }
        } else if (it.productId) {
          deductByProdId.set(it.productId, (deductByProdId.get(it.productId) ?? 0) + it.requiredQty);
          newMutations.push({
            id: `mut-${Date.now()}-${it.id}`,
            productId: it.productId,
            sku: it.sku,
            productName: it.productName,
            type: 'keluar' as const,
            quantity: it.requiredQty,
            referenceTracking: order.trackingNumber,
            referenceOrderId: order.orderId,
            adminName: pic,
            note: isOverride ? `Override Supervisor: ${reason}` : 'Verifikasi Pesanan Admin',
            createdAt: timestamp,
          });
        }
      }

      const nextProducts = prev.products.map((p) => {
        const deduct = deductByProdId.get(p.id) ?? 0;
        return deduct > 0 ? { ...p, stock: Math.max(0, p.stock - deduct) } : p;
      });

      const nextOrders = prev.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: 'verified' as const,
              verifiedBy: pic,
              verifiedAt: timestamp,
              verifiedAtIso: new Date().toISOString(),
              supervisorOverride: isOverride,
              overrideReason: isOverride ? reason : undefined,
              items: o.items.map((it) => ({ ...it, scannedQty: it.requiredQty })),
            }
          : o,
      );

      return {
        ...prev,
        products: nextProducts,
        orders: nextOrders,
        mutations: [...newMutations, ...prev.mutations],
      };
    });

    void syncCompleteVerification(order.id, pic, isOverride, reason || undefined);
    playFeedback('complete', soundOn);
    setBanner({
      kind: 'ok',
      text: `Resi ${order.trackingNumber} selesai diverifikasi oleh ${pic} — stok alokasi otomatis berkurang`,
    });
    setOverrideOpen(false);
    setOverrideReason('');
    setTimeout(() => trackingRef.current?.focus(), 60);
  };

  const scanProductBarcode = (rawBarcode: string) => {
    unlockAudio();
    const code = rawBarcode.trim().toUpperCase();
    setProductInput('');
    if (!code || !activeOrder || activeOrder.status !== 'pending') return;

    const itemIdx = activeOrder.items.findIndex(
      (it) => it.barcode.toUpperCase() === code || it.sku.toUpperCase() === code,
    );

    if (itemIdx === -1) {
      playFeedback('error', soundOn);
      setBanner({
        kind: 'err',
        text: `Barcode "${code}" tidak termasuk dalam pesanan ${activeOrder.trackingNumber}`,
      });
      productRef.current?.focus();
      return;
    }

    const targetItem = activeOrder.items[itemIdx];
    if (targetItem.scannedQty >= targetItem.requiredQty) {
      playFeedback('error', soundOn);
      setBanner({
        kind: 'err',
        text: `Jumlah scan melebihi pesanan — "${targetItem.productName}" sudah lengkap (${targetItem.scannedQty}/${targetItem.requiredQty})`,
      });
      productRef.current?.focus();
      return;
    }

    const updatedItems = activeOrder.items.map((it, i) =>
      i === itemIdx ? { ...it, scannedQty: it.scannedQty + 1 } : it,
    );
    const updatedOrder: OrderVerification = { ...activeOrder, items: updatedItems };
    const allDone = updatedItems.every((it) => it.scannedQty >= it.requiredQty);

    if (allDone) {
      completeOrder(updatedOrder, false);
    } else {
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === activeOrder.id ? updatedOrder : o)),
      }));
      void syncItemScanProgress(targetItem.id, targetItem.scannedQty + 1);
      playFeedback('step', soundOn);
      setBanner({
        kind: 'ok',
        text: `Cocok: ${targetItem.productName} (${targetItem.scannedQty + 1}/${targetItem.requiredQty}).`,
      });
      productRef.current?.focus();
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSku.trim() || !newName.trim()) return;
    const qty = Math.max(0, parseInt(newStock, 10) || 0);
    const sku = newSku.trim().toUpperCase();
    const name = newName.trim();
    const barcode = sku;
    setCsvNotice(null);

    if (state.products.some((p) => p.sku.toUpperCase() === sku)) {
      setCsvNotice({
        kind: 'err',
        text: `SKU "${sku}" sudah ada. Klik ikon pensil di baris SKU untuk ubah stok fisiknya.`,
      });
      return;
    }

    const res = await syncInsertProduct({ sku, name, variant: 'Produk Jadi', barcode, stock: qty });
    if (!res.ok) {
      setCsvNotice({ kind: 'err', text: `Gagal menambah SKU "${sku}": ${res.error}` });
      return;
    }

    setState((prev) => ({
      ...prev,
      products: [
        {
          id: res.id || `prod-${Date.now()}`,
          sku,
          name,
          variant: 'Produk Jadi',
          barcode,
          stock: qty,
          initialStock: qty,
        },
        ...prev.products,
      ],
    }));
    setNewSku('');
    setNewName('');
    setNewStock('50');
    setShowAddSkuForm(false);
    setCsvNotice({ kind: 'ok', text: `SKU "${sku}" ditambahkan dengan stok fisik ${qty}.` });
  };

  const handleSaveProductStock = async (prod: AppState['products'][number]) => {
    const parsed = parseInt(editingStockVal, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setCsvNotice({ kind: 'err', text: 'Jumlah stok fisik harus angka minimal 0.' });
      return;
    }
    const nextStock = Math.floor(parsed);
    if (nextStock === prod.stock) {
      setEditingStockId(null);
      return;
    }
    const pic = adminName.trim() || session?.username || 'Admin Gudang';
    setSavingStock(true);
    setCsvNotice(null);

    const res = await syncUpdateProductStock({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      prevStock: prod.stock,
      newStock: nextStock,
      adminName: pic,
    });
    setSavingStock(false);
    if (!res.ok) {
      setCsvNotice({ kind: 'err', text: `Gagal simpan stok "${prod.sku}": ${res.error}` });
      return;
    }

    if (isSupabaseConfigured) {
      const refreshed = await fetchCloudState();
      if (refreshed) {
        setState(refreshed);
        setEditingStockId(null);
        setCsvNotice({
          kind: 'ok',
          text: `Stok fisik "${prod.sku}" diperbarui (${prod.stock} → ${nextStock}).`,
        });
        return;
      }
    }

    const diff = nextStock - prod.stock;
    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.id === prod.id ? { ...p, stock: nextStock } : p)),
      mutations: [
        {
          id: `mut-${Date.now()}-${prod.sku}`,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          type: diff > 0 ? 'masuk' : 'penyesuaian',
          quantity: Math.abs(diff),
          adminName: pic,
          note:
            diff > 0
              ? `Stok masuk (${prod.stock} -> ${nextStock})`
              : `Penyesuaian opname (${prod.stock} -> ${nextStock})`,
          createdAt: nowWibLabel(),
        },
        ...prev.mutations,
      ],
    }));
    setEditingStockId(null);
    setCsvNotice({
      kind: 'ok',
      text: `Stok fisik "${prod.sku}" diperbarui (${prod.stock} → ${nextStock}).`,
    });
  };

  const handleExportCsv = () => {
    const headers = ['No_Resi', 'Order_ID', 'Platform', 'Ekspedisi', 'Pembeli', 'Status', 'Total_Unit', 'Admin', 'Waktu_Verifikasi'];
    const rows = filteredAudit.map((o) => [
      o.trackingNumber || '-',
      o.orderId,
      PLATFORM_LABEL[o.platform] || o.platform,
      o.expedisi,
      o.buyerName,
      STATUS_META[o.status].label,
      o.items.reduce((sum, it) => sum + Math.max(0, it.requiredQty), 0),
      o.verifiedBy || '-',
      o.verifiedAt || '-',
    ]);
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `manifest-gudangkita-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  if (!session) {
    return (
      <LoginPage
        onLoginSuccess={(nextSession) => {
          setSession(nextSession);
          setAdminName(nextSession.username);
        }}
      />
    );
  }

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'verify',
      label: 'Scan Pesanan',
      icon: <ScanBarcode className="w-4 h-4 shrink-0" />,
      badge: stats.pending > 0 ? stats.pending : undefined,
    },
    {
      id: 'orders',
      label: 'Daftar Pesanan',
      icon: <ListChecks className="w-4 h-4 shrink-0" />,
      badge: stats.unprocessed > 0 ? stats.unprocessed : undefined,
    },
    {
      id: 'stock',
      label: 'Stok & Bundling',
      icon: <Boxes className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'audit',
      label: 'Riwayat & Manifest',
      icon: <ClipboardList className="w-4 h-4 shrink-0" />,
      badge: stats.verified > 0 ? stats.verified : undefined,
    },
  ];

  const pageMeta: Record<ActiveTab, { title: string; subtitle: string }> = {
    verify: {
      title: 'Stasiun Scan Pesanan',
      subtitle: 'Scan resi lalu verifikasi SKU fisik produk sebelum masuk meja packing',
    },
    orders: {
      title: 'Daftar Pesanan',
      subtitle: 'Antrean pesanan aktif Shopee & TikTok yang disinkronkan dari Pusat Integrasi',
    },
    stock: {
      title: 'Stok SKU & Bundling',
      subtitle: 'Kelola stok fisik gudang, pantau alokasi pesanan aktif, resep bundling, dan mutasi stok',
    },
    audit: {
      title: 'Riwayat & Manifest Kurir',
      subtitle: 'Rekap pesanan terverifikasi, pembatalan, dan cetak serah terima ekspedisi',
    },
  };

  const activeOrderTotals = activeOrder
    ? {
        scanned: activeOrder.items.reduce((s, it) => s + it.scannedQty, 0),
        required: activeOrder.items.reduce((s, it) => s + it.requiredQty, 0),
      }
    : { scanned: 0, required: 0 };

  const hasOrderFilters =
    orderPlatformFilter !== 'all' || orderExpedisiFilter !== 'all' || orderSearch.trim().length > 0;
  const hasAuditFilters =
    auditPlatformFilter !== 'all' ||
    auditExpedisiFilter !== 'all' ||
    auditSearch.trim().length > 0 ||
    auditFromDate.length > 0 ||
    auditToDate.length > 0;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-60 sticky top-0 h-screen flex-col border-r border-zinc-200 bg-white shrink-0 justify-between">
        <div className="p-4 space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Warehouse className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-zinc-900 leading-tight truncate">
                GudangKita
              </div>
              <div className="text-[11px] text-zinc-500 leading-tight">
                Verifikasi Pesanan
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-400">
              Operasional
            </div>
            {navItems.map((n) => {
              const active = activeTab === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setActiveTab(n.id)}
                  className={`w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className={active ? 'text-white' : 'text-zinc-400'}>{n.icon}</span>
                    <span className="truncate">{n.label}</span>
                  </span>
                  {typeof n.badge === 'number' && (
                    <span
                      className={`font-mono text-[11px] tabular px-1.5 py-0.5 rounded-md ${
                        active ? 'bg-white/15 text-white' : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      {n.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-zinc-100 space-y-2.5">
          <div className="px-2.5 py-2 rounded-lg bg-zinc-50 border border-zinc-200/80 space-y-0.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-zinc-600 font-medium">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${isSupabaseConfigured ? 'bg-emerald-500' : 'bg-amber-500'}`}
                />
                <span>{isSupabaseConfigured ? 'Supabase aktif' : 'Mode lokal'}</span>
              </span>
              <span className="font-mono text-[10px] text-zinc-400">10m sync</span>
            </div>
            {state.lastSyncedAt && (
              <div className="text-[10px] text-zinc-400 font-mono truncate">
                Sync: {state.lastSyncedAt}
              </div>
            )}
          </div>

          <div className="px-2.5 py-2 rounded-lg border border-zinc-200/80 bg-white flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-zinc-100 text-zinc-600 flex items-center justify-center shrink-0">
              <UserCheck className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-zinc-900 truncate">{adminName}</div>
              {session.email && (
                <div className="text-[11px] text-zinc-400 truncate">{session.email}</div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-medium text-zinc-600 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-zinc-200">
          <div className="px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="lg:hidden w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                <PackageCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-semibold tracking-tight text-zinc-900 truncate">
                  {pageMeta[activeTab].title}
                </h1>
                <p className="hidden sm:block text-xs text-zinc-500 truncate">
                  {pageMeta[activeTab].subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleToggleSound}
                className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  soundOn
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                    : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50'
                }`}
              >
                {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{soundOn ? 'Suara aktif' : 'Senyap'}</span>
              </button>
              {!isSupabaseConfigured && (
                <button
                  type="button"
                  onClick={handleResetDemo}
                  title="Reset data lokal"
                  className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-600 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Reset lokal</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Keluar"
                className="lg:hidden h-8 inline-flex items-center justify-center px-2.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mobile Horizontal Nav */}
          <nav className="lg:hidden flex items-center gap-1 px-3 py-2 overflow-x-auto border-t border-zinc-100">
            {navItems.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setActiveTab(n.id)}
                className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === n.id
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-600'
                }`}
              >
                {n.icon}
                <span>{n.label}</span>
              </button>
            ))}
          </nav>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
          {/* TAB 1: VERIFIKASI ADMIN (SCAN PESANAN) */}
          {activeTab === 'verify' && (
            <div className="space-y-5">
              {/* Top Card: Scan Input Bar */}
              <section className="bg-white border border-zinc-200 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        activeOrder && activeOrder.status === 'pending' ? 'bg-teal-600' : 'bg-emerald-500'
                      }`}
                    />
                    <h2 className="text-sm font-semibold text-zinc-900">
                      {activeOrder && activeOrder.status === 'pending'
                        ? `Scan produk untuk resi ${activeOrder.trackingNumber || activeOrder.orderId}`
                        : 'Siap scan paket berikutnya'}
                    </h2>
                  </div>
                  <div className="text-xs text-zinc-500 tabular">
                    Antrean siap verifikasi:{' '}
                    <span className="font-mono font-semibold text-zinc-900">{stats.pending}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      openOrderByTracking(trackingInput);
                    }}
                  >
                    <label
                      htmlFor="vp-resi-input"
                      className="flex items-center justify-between text-xs font-medium text-zinc-700 mb-1.5"
                    >
                      <span>Nomor resi atau order ID</span>
                      <kbd className="px-1.5 py-0.5 rounded border border-zinc-200 bg-zinc-50 font-mono text-[10px] text-zinc-400">
                        Enter
                      </kbd>
                    </label>
                    <input
                      ref={trackingRef}
                      id="vp-resi-input"
                      type="text"
                      value={trackingInput}
                      onChange={(e) => setTrackingInput(e.target.value)}
                      placeholder="Scan atau ketik nomor resi"
                      autoFocus
                      className="w-full h-11 px-3.5 rounded-xl border border-zinc-200 bg-zinc-50 font-mono text-xs font-medium text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 transition-colors"
                    />
                  </form>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      scanProductBarcode(productInput);
                    }}
                  >
                    <label
                      htmlFor="vp-sku-input"
                      className="flex items-center justify-between text-xs font-medium text-zinc-700 mb-1.5"
                    >
                      <span>SKU atau QR produk</span>
                      <kbd className="px-1.5 py-0.5 rounded border border-zinc-200 bg-zinc-50 font-mono text-[10px] text-zinc-400">
                        Enter
                      </kbd>
                    </label>
                    <input
                      ref={productRef}
                      id="vp-sku-input"
                      type="text"
                      value={productInput}
                      onChange={(e) => setProductInput(e.target.value)}
                      placeholder="Scan barcode atau QR botol"
                      className="w-full h-11 px-3.5 rounded-xl border border-zinc-200 bg-zinc-50 font-mono text-xs font-medium text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 transition-colors"
                    />
                  </form>
                </div>

                {/* Quick demo chips: HANYA muncul di mode lokal, dibatasi maks 5 */}
                {!isSupabaseConfigured && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-zinc-100">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-zinc-400">Contoh resi lokal:</span>
                      {pendingQueue.slice(0, 5).map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => openOrderByTracking(o.trackingNumber)}
                          className="px-2 py-0.5 rounded-md border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 font-mono font-medium text-zinc-700 cursor-pointer"
                        >
                          {o.trackingNumber}
                        </button>
                      ))}
                    </div>
                    {activeOrder && activeOrder.status === 'pending' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-zinc-400">Contoh SKU:</span>
                        {state.products.slice(0, 5).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => scanProductBarcode(p.barcode)}
                            className="px-2 py-0.5 rounded-md border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-800 font-mono font-medium cursor-pointer"
                          >
                            {p.sku}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {banner && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                      banner.kind === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : banner.kind === 'err'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-zinc-100 border-zinc-200 text-zinc-800'
                    }`}
                  >
                    {banner.kind === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    ) : banner.kind === 'err' ? (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                    ) : (
                      <ScanBarcode className="w-4 h-4 shrink-0 text-zinc-600" />
                    )}
                    <span>{banner.text}</span>
                  </div>
                )}
              </section>

              {/* Bottom 2-Column Split (Bounded height: h-[460px]) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left: Scan Saat Ini */}
                <section className="lg:col-span-7 bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden flex flex-col h-[460px]">
                  <div className="p-5 border-b border-zinc-100 space-y-3 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-zinc-900">Scan Saat Ini</h3>
                        {activeOrder && (
                          <div className="text-xs text-zinc-500 mt-0.5 truncate">
                            {activeOrder.buyerName} · {PLATFORM_LABEL[activeOrder.platform] || activeOrder.platform} ·{' '}
                            {activeOrder.expedisi === '-' ? 'Kurir marketplace' : activeOrder.expedisi}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {activeOrder && (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${STATUS_META[activeOrder.status].badge}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${STATUS_META[activeOrder.status].dot}`} />
                            <span>{STATUS_META[activeOrder.status].label}</span>
                          </span>
                        )}
                        {activeOrder && activeOrder.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => setOverrideOpen((v) => !v)}
                            className="h-7 inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-[11px] font-medium text-zinc-700 transition-colors cursor-pointer"
                          >
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                            <span>Override</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="font-mono text-sm font-semibold text-teal-700 truncate">
                        {activeOrder ? activeOrder.trackingNumber || activeOrder.orderId : '—'}
                      </div>
                      {activeOrder && activeOrderTotals.required > 0 && (
                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="w-28 h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                            <div
                              className="h-full bg-teal-600 transition-[width] duration-200"
                              style={{
                                width: `${Math.min(100, Math.round((activeOrderTotals.scanned / activeOrderTotals.required) * 100))}%`,
                              }}
                            />
                          </div>
                          <span className="font-mono text-xs font-medium text-zinc-600 tabular">
                            {activeOrderTotals.scanned}/{activeOrderTotals.required} unit
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {overrideOpen && activeOrder && activeOrder.status === 'pending' && (
                    <div className="px-5 py-3 bg-amber-50/70 border-b border-amber-200 text-xs space-y-2 shrink-0">
                      <div className="font-medium text-amber-900">Konfirmasi manual supervisor</div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                          placeholder="Alasan (mis. barcode botol rusak)"
                          className="flex-1 h-8 px-3 rounded-lg border border-amber-300 bg-white text-zinc-900 focus:outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          disabled={!overrideReason.trim()}
                          onClick={() => completeOrder(activeOrder, true, overrideReason.trim())}
                          className="h-8 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-medium cursor-pointer"
                        >
                          Sahkan
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="bg-zinc-50 border-b border-zinc-100 px-5 py-2 flex items-center justify-between text-xs font-medium text-zinc-500 shrink-0">
                    <span>Produk &amp; SKU</span>
                    <span>Terverifikasi</span>
                  </div>

                  {!activeOrder ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                      <div className="w-11 h-11 rounded-xl bg-zinc-100 text-zinc-400 flex items-center justify-center">
                        <ScanBarcode className="w-5 h-5" />
                      </div>
                      <div className="text-sm font-medium text-zinc-800">Belum ada paket aktif</div>
                      <p className="text-xs text-zinc-500 max-w-xs leading-relaxed">
                        Scan nomor resi pada kolom kiri atas atau pilih pesanan dari tab Daftar Pesanan.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-100 flex-1 overflow-y-auto">
                      {activeOrder.items.map((it) => {
                        const done = it.scannedQty >= it.requiredQty;
                        return (
                          <div
                            key={it.id}
                            className={`px-5 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                              done ? 'bg-emerald-50/40' : 'bg-white'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-xs font-semibold text-zinc-900 truncate">
                                {it.sku}
                              </div>
                              <div className="text-xs text-zinc-500 mt-0.5 line-clamp-2">
                                {it.productName}
                              </div>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-lg font-mono text-xs font-semibold tabular shrink-0 ${
                                done
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-zinc-100 text-zinc-900 border border-zinc-200'
                              }`}
                            >
                              {it.scannedQty}/{it.requiredQty}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Right: Riwayat Pemeriksaan */}
                <section className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden flex flex-col h-[460px]">
                  <div className="p-5 border-b border-zinc-100 flex items-end justify-between gap-3 shrink-0">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">Riwayat Pemeriksaan</h3>
                      <div className="text-xs text-zinc-500 mt-0.5">Paket selesai diverifikasi</div>
                    </div>
                    <div className="text-3xl font-semibold text-teal-700 font-mono tabular leading-none">
                      {stats.verified}
                    </div>
                  </div>

                  <div className="overflow-auto flex-1">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-100">
                        <tr className="text-zinc-500 font-medium">
                          <th className="py-2.5 px-4 w-10 font-medium">#</th>
                          <th className="py-2.5 px-3 font-medium">Resi</th>
                          <th className="py-2.5 px-3 font-medium">SKU</th>
                          <th className="py-2.5 px-4 text-right font-medium">Qty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {verifiedOrdersList.map((o, idx) => {
                          const skuList = o.items.map((i) => i.sku).join(', ');
                          const totalQty = o.items.reduce((sum, i) => sum + i.requiredQty, 0);
                          return (
                            <tr
                              key={o.id}
                              onClick={() => setActiveOrderId(o.id)}
                              className="hover:bg-zinc-50 transition-colors cursor-pointer"
                            >
                              <td className="py-2.5 px-4 text-zinc-400 font-mono tabular">{idx + 1}</td>
                              <td className="py-2.5 px-3 font-mono font-medium text-zinc-900 whitespace-nowrap">
                                {o.trackingNumber}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-zinc-600 max-w-[140px] truncate">
                                {skuList}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold text-zinc-900 tabular">
                                {totalQty}
                              </td>
                            </tr>
                          );
                        })}
                        {stats.verified === 0 && (
                          <tr>
                            <td colSpan={4} className="py-12 text-center text-zinc-400">
                              Belum ada pesanan yang selesai diverifikasi.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* TAB 2: DAFTAR PESANAN */}
          {activeTab === 'orders' && (
            <section className="bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden">
              {/* Row 1: Status Tabs + Sync Controls */}
              <div className="p-4 sm:px-5 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  {([
                    { id: 'pending', label: 'Siap Verifikasi', count: stats.pending },
                    { id: 'unprocessed', label: 'Belum Diproses', count: stats.unprocessed },
                    { id: 'verified', label: 'Terverifikasi', count: stats.verified },
                    { id: 'cancelled', label: 'Dibatalkan', count: stats.cancelled },
                    { id: 'all', label: 'Semua', count: state.orders.length },
                  ] as const).map((tab) => {
                    const active = orderStatusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setOrderStatusFilter(tab.id)}
                        className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-lg font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-zinc-900 text-white'
                            : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`font-mono text-[11px] tabular ${
                            active ? 'text-zinc-300' : 'text-zinc-400'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {state.lastSyncedAt && (
                    <span className="hidden xl:inline-block px-2 py-1 rounded-md bg-zinc-50 border border-zinc-200 font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                      Sync: {state.lastSyncedAt}
                    </span>
                  )}
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="date"
                      value={syncFromDate}
                      onChange={(e) => setSyncFromDate(e.target.value)}
                      aria-label="Tanggal awal"
                      className="h-8 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 font-mono text-[11px] focus:outline-none focus:border-teal-600"
                    />
                    <span className="text-zinc-400">–</span>
                    <input
                      type="date"
                      value={syncToDate}
                      onChange={(e) => setSyncToDate(e.target.value)}
                      aria-label="Tanggal akhir"
                      className="h-8 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 font-mono text-[11px] focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  {isSupabaseConfigured && (
                    <button
                      type="button"
                      disabled={refreshingCloud || syncingOrders}
                      onClick={handleRefreshCloud}
                      title="Muat ulang data terbaru hasil auto-sync dari Supabase"
                      className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-60 text-xs font-medium text-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingCloud ? 'animate-spin' : ''}`} />
                      <span>Segarkan</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={syncingOrders}
                    onClick={handleSyncOrders}
                    className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingOrders ? 'animate-spin' : ''}`} />
                    <span>{syncingOrders ? 'Menarik...' : 'Tarik Pesanan'}</span>
                  </button>
                </div>
              </div>

              {/* Row 2: Search & Filter Bar */}
              <div className="px-4 sm:px-5 py-3 bg-zinc-50/60 border-b border-zinc-200 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Cari resi, order ID, atau pembeli"
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-teal-600"
                  />
                </div>
                <select
                  value={orderPlatformFilter}
                  onChange={(e) => setOrderPlatformFilter(e.target.value)}
                  aria-label="Filter platform"
                  className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-teal-600"
                >
                  <option value="all">Semua platform</option>
                  <option value="shopee">Shopee</option>
                  <option value="tiktok_shop">TikTok Shop</option>
                  <option value="tokopedia">Tokopedia</option>
                  <option value="lazada">Lazada</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
                <select
                  value={orderExpedisiFilter}
                  onChange={(e) => setOrderExpedisiFilter(e.target.value)}
                  aria-label="Filter ekspedisi"
                  className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-teal-600"
                >
                  <option value="all">Semua ekspedisi</option>
                  <option value="-">Kurir marketplace</option>
                  {expedisiOptions.map((exp) => (
                    <option key={exp} value={exp}>
                      {exp}
                    </option>
                  ))}
                </select>
                {hasOrderFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setOrderSearch('');
                      setOrderPlatformFilter('all');
                      setOrderExpedisiFilter('all');
                    }}
                    className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {syncNotice && (
                <div
                  className={`mx-4 sm:mx-5 mt-3 px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                    syncNotice.kind === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {syncNotice.kind === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  )}
                  <span>{syncNotice.text}</span>
                </div>
              )}

              <div className="max-h-[540px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-200">
                    <tr className="text-zinc-500 whitespace-nowrap">
                      <th className="py-2.5 pl-5 pr-3 font-medium">Resi &amp; Order</th>
                      <th className="py-2.5 px-3 font-medium">Platform &amp; Ekspedisi</th>
                      <th className="py-2.5 px-3 min-w-[220px] font-medium">Isi Paket</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 pl-3 pr-5 text-right w-28 font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {paginatedOrders.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-zinc-400">
                          Tidak ada pesanan pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      paginatedOrders.map((o) => (
                        <tr key={o.id} className="hover:bg-zinc-50/80 transition-colors align-middle">
                          <td className="py-3 pl-5 pr-3 max-w-[220px]">
                            <div className="font-mono font-semibold text-zinc-900 truncate">
                              {o.trackingNumber || 'Belum ada resi'}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                              {o.buyerName} · <span className="font-mono">{o.orderId}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-zinc-700 whitespace-nowrap max-w-[160px]">
                            <div className="font-medium text-zinc-900">{PLATFORM_LABEL[o.platform]}</div>
                            <div className={`text-[11px] truncate mt-0.5 ${o.expedisi === '-' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                              {o.expedisi === '-' ? 'Kurir marketplace' : o.expedisi}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-zinc-700 min-w-[220px] max-w-[360px]">
                            <div className="space-y-1">
                              {o.items.map((it) => (
                                <div key={it.id} className="tabular leading-snug line-clamp-2">
                                  <span className="text-zinc-800">{it.productName}</span>{' '}
                                  <span className="font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                                    ({it.scannedQty}/{it.requiredQty})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border whitespace-nowrap ${
                                STATUS_META[o.status].badge
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${STATUS_META[o.status].dot}`} />
                              <span>{STATUS_META[o.status].label}</span>
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap w-28">
                            {o.status === 'pending' ? (
                              <button
                                type="button"
                                onClick={() => openOrderByTracking(o.trackingNumber)}
                                className="h-7 inline-flex items-center justify-center px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                              >
                                Buka Scan
                              </button>
                            ) : o.status === 'unprocessed' ? (
                              <span className="text-[11px] text-zinc-400 whitespace-nowrap">Menunggu resi</span>
                            ) : (
                              <span className="text-[11px] text-zinc-500 whitespace-nowrap">{o.verifiedBy || '—'}</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <TablePagination
                totalItems={filteredOrders.length}
                page={orderPage}
                pageSize={orderPageSize}
                onPageChange={setOrderPage}
                onPageSizeChange={setOrderPageSize}
                itemLabel="pesanan"
              />
            </section>
          )}

          {/* TAB 3: STOK ALOKASI PESANAN */}
          {activeTab === 'stock' && (
            <div className="space-y-5">
              {/* 3 Ringkasan Stok ala BigSeller — quiet neutral cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-xs">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>Tersedia (siap jual)</span>
                  </div>
                  <div className="text-2xl font-semibold text-emerald-700 font-mono tabular mt-1.5">
                    {allocatedStock.totalAvailable}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    Stok fisik dikurangi pesanan aktif
                  </div>
                </div>
                <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-xs">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    <span>Dialokasikan (terkunci)</span>
                  </div>
                  <div className="text-2xl font-semibold text-amber-700 font-mono tabular mt-1.5">
                    {allocatedStock.totalAllocated}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    Pesanan Belum Diproses &amp; Siap Verifikasi
                  </div>
                </div>
                <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-xs">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
                    <span>Fisik gudang (on-hand)</span>
                  </div>
                  <div className="text-2xl font-semibold text-zinc-900 font-mono tabular mt-1.5">
                    {stats.totalStock}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    Berkurang otomatis saat scan selesai
                  </div>
                </div>
              </div>

              {/* Full-width Sub-Tabbed Workspace */}
              <section className="bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden">
                <div className="px-4 sm:px-5 pt-3 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 text-xs -mb-px">
                    {([
                      { id: 'sku', label: 'Daftar SKU', count: state.products.length },
                      { id: 'bundle', label: 'Mapping Bundling', count: (state.bundles ?? []).length },
                      { id: 'mutations', label: 'Mutasi Stok', count: state.mutations.length },
                    ] as const).map((t) => {
                      const active = stockSubTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setStockSubTab(t.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-2.5 border-b-2 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'border-zinc-900 text-zinc-900'
                              : 'border-transparent text-zinc-500 hover:text-zinc-800'
                          }`}
                        >
                          <span>{t.label}</span>
                          <span className="font-mono text-[11px] text-zinc-400 tabular">{t.count}</span>
                        </button>
                      );
                    })}
                  </div>

                  {stockSubTab === 'sku' && (
                    <div className="flex flex-wrap items-center gap-2 pb-2.5 text-xs">
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleImportProductsCsv}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAddSkuForm((v) => !v)}
                        className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-lg border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          showAddSkuForm
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Tambah SKU</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncingProducts}
                        onClick={handleSyncProductsFromPI}
                        className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingProducts ? 'animate-spin' : ''}`} />
                        <span>{syncingProducts ? 'Menarik...' : 'Tarik SKU'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadProductTemplate}
                        className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Template CSV</span>
                      </button>
                      <button
                        type="button"
                        disabled={importingCsv}
                        onClick={() => csvInputRef.current?.click()}
                        className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-60 text-zinc-700 font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{importingCsv ? 'Mengimpor...' : 'Import CSV'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* SUB-TAB A: DAFTAR SKU */}
                {stockSubTab === 'sku' && (
                  <>
                    <div className="px-4 sm:px-5 py-3 bg-zinc-50/60 border-b border-zinc-200 flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[220px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={stockSearch}
                          onChange={(e) => setStockSearch(e.target.value)}
                          placeholder="Cari SKU atau nama produk"
                          className="w-full h-8 pl-8 pr-3 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                      <select
                        value={stockFilter}
                        onChange={(e) => setStockFilter(e.target.value as 'all' | 'allocated' | 'shortage')}
                        aria-label="Filter kondisi stok"
                        className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-teal-600"
                      >
                        <option value="all">Semua SKU</option>
                        <option value="allocated">Ada alokasi pesanan</option>
                        <option value="shortage">Stok kurang</option>
                      </select>
                      {(stockSearch || stockFilter !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setStockSearch('');
                            setStockFilter('all');
                          }}
                          className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 transition-colors cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>

                    {showAddSkuForm && (
                      <form
                        onSubmit={handleAddProduct}
                        className="px-4 sm:px-5 py-3.5 bg-zinc-50 border-b border-zinc-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs items-center"
                      >
                        <input
                          type="text"
                          required
                          value={newSku}
                          onChange={(e) => setNewSku(e.target.value)}
                          placeholder="SKU / QR Produk"
                          className="sm:col-span-4 h-9 px-3 rounded-lg border border-zinc-200 bg-white font-mono text-zinc-900 focus:outline-none focus:border-teal-600"
                        />
                        <input
                          type="text"
                          required
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                          placeholder="Nama produk jadi"
                          className="sm:col-span-5 h-9 px-3 rounded-lg border border-zinc-200 bg-white text-zinc-900 focus:outline-none focus:border-teal-600"
                        />
                        <div className="sm:col-span-3 flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            required
                            value={newStock}
                            onChange={(e) => setNewStock(e.target.value)}
                            aria-label="Stok awal"
                            className="w-20 h-9 px-2.5 rounded-lg border border-zinc-200 bg-white font-mono tabular font-medium text-center focus:outline-none focus:border-teal-600"
                          />
                          <button
                            type="submit"
                            className="flex-1 h-9 inline-flex items-center justify-center gap-1 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white font-medium cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Simpan</span>
                          </button>
                        </div>
                      </form>
                    )}

                    {csvNotice && (
                      <div
                        className={`mx-4 sm:mx-5 mt-3 px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                          csvNotice.kind === 'ok'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {csvNotice.kind === 'ok' ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                        )}
                        <span>{csvNotice.text}</span>
                      </div>
                    )}

                    <div className="max-h-[520px] overflow-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-200">
                          <tr className="text-zinc-500 whitespace-nowrap">
                            <th className="py-2.5 pl-5 pr-3 font-medium">Produk &amp; SKU</th>
                            <th className="py-2.5 px-3 text-right font-medium w-28">Tersedia</th>
                            <th className="py-2.5 px-3 text-right font-medium w-28">Dialokasikan</th>
                            <th className="py-2.5 pl-3 pr-5 text-right font-medium w-44">Fisik</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {paginatedProducts.map((p) => {
                            const locked = allocatedStock.byId.get(p.id) ?? 0;
                            const available = p.stock - locked;
                            const shortage = available < 0;
                            const isEditing = editingStockId === p.id;
                            return (
                              <tr key={p.id} className="hover:bg-zinc-50/80 transition-colors">
                                <td className="py-3 pl-5 pr-3">
                                  <div className="font-medium text-zinc-900">{p.name}</div>
                                  <div className="text-[11px] text-zinc-500 font-mono mt-0.5">{p.sku}</div>
                                </td>
                                <td className="py-3 px-3 text-right whitespace-nowrap">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md border font-mono font-semibold tabular ${
                                      shortage
                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                                    }`}
                                  >
                                    {Math.max(0, available)}
                                  </span>
                                  {shortage && (
                                    <div className="text-[10px] font-medium text-rose-600 mt-0.5">
                                      Kurang {Math.abs(available)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right whitespace-nowrap">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md border font-mono font-semibold tabular ${
                                      locked > 0
                                        ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                        : 'bg-zinc-50 text-zinc-400 border-zinc-200'
                                    }`}
                                  >
                                    {locked}
                                  </span>
                                </td>
                                <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                                  {isEditing ? (
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        value={editingStockVal}
                                        onChange={(e) => setEditingStockVal(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            void handleSaveProductStock(p);
                                          } else if (e.key === 'Escape') {
                                            setEditingStockId(null);
                                          }
                                        }}
                                        aria-label={`Stok fisik ${p.sku}`}
                                        autoFocus
                                        className="w-20 h-7 px-2 rounded-md border border-teal-600 bg-white font-mono text-xs font-semibold text-right text-zinc-900 tabular focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        disabled={savingStock}
                                        onClick={() => void handleSaveProductStock(p)}
                                        title="Simpan stok fisik"
                                        className="h-7 w-7 inline-flex items-center justify-center rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white cursor-pointer"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={savingStock}
                                        onClick={() => setEditingStockId(null)}
                                        title="Batal"
                                        className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-600 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      <span className="inline-block px-2.5 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 font-mono font-semibold text-zinc-900 tabular">
                                        {p.stock}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingStockId(p.id);
                                          setEditingStockVal(String(p.stock));
                                        }}
                                        title={`Ubah stok fisik ${p.sku}`}
                                        className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 transition-colors cursor-pointer"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {paginatedProducts.length === 0 && (
                            <tr>
                              <td colSpan={4} className="py-12 text-center text-zinc-400">
                                {state.products.length === 0
                                  ? 'Belum ada data SKU — gunakan Tarik SKU, Tambah SKU, atau Import CSV.'
                                  : 'Tidak ada SKU yang cocok dengan pencarian.'}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <TablePagination
                      totalItems={filteredProducts.length}
                      page={stockPage}
                      pageSize={stockPageSize}
                      onPageChange={setStockPage}
                      onPageSizeChange={setStockPageSize}
                      itemLabel="SKU"
                    />
                  </>
                )}

                {/* SUB-TAB B: MAPPING SKU BUNDLING */}
                {stockSubTab === 'bundle' && (
                  <>
                    <div className="p-4 sm:px-5 bg-zinc-50/60 border-b border-zinc-200 space-y-3">
                      <p className="text-xs text-zinc-500">
                        Pecah 1 SKU paket (mis. twinpack atau buy 1 get 1) ke komponen botol fisiknya agar alokasi dan potongan stok saat scan akurat.
                      </p>

                      {bundleNotice && (
                        <div
                          className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                            bundleNotice.kind === 'ok'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {bundleNotice.kind === 'ok' ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                          )}
                          <span>{bundleNotice.text}</span>
                        </div>
                      )}

                      <form onSubmit={handleAddBundleComponent} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                        <input
                          type="text"
                          required
                          value={bundleSkuInput}
                          onChange={(e) => setBundleSkuInput(e.target.value)}
                          placeholder="SKU Bundling (mis. SP-TWINPACK-01)"
                          className="sm:col-span-4 h-9 px-3 rounded-lg border border-zinc-200 bg-white font-mono text-zinc-900 focus:outline-none focus:border-teal-600"
                        />
                        <select
                          required
                          value={bundleCompId}
                          onChange={(e) => setBundleCompId(e.target.value)}
                          className="sm:col-span-5 h-9 px-3 rounded-lg border border-zinc-200 bg-white text-zinc-800 focus:outline-none focus:border-teal-600"
                        >
                          <option value="">Pilih komponen botol fisik</option>
                          {state.products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.sku} — {p.name}
                            </option>
                          ))}
                        </select>
                        <div className="sm:col-span-3 flex items-center gap-2">
                          <input
                            type="number"
                            min="1"
                            required
                            value={bundleQtyInput}
                            onChange={(e) => setBundleQtyInput(e.target.value)}
                            title="Qty per 1 paket"
                            className="w-20 h-9 px-2.5 rounded-lg border border-zinc-200 bg-white font-mono tabular font-medium text-center focus:outline-none focus:border-teal-600"
                          />
                          <button
                            type="submit"
                            className="flex-1 h-9 inline-flex items-center justify-center gap-1 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white font-medium cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Simpan</span>
                          </button>
                        </div>
                      </form>
                    </div>

                    <div className="max-h-[480px] overflow-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-200">
                          <tr className="text-zinc-500 whitespace-nowrap">
                            <th className="py-2.5 pl-5 pr-3 font-medium">SKU Bundling</th>
                            <th className="py-2.5 px-3 font-medium">Komponen Botol Fisik</th>
                            <th className="py-2.5 px-3 text-right font-medium w-28">Qty / Paket</th>
                            <th className="py-2.5 pl-3 pr-5 text-right font-medium w-20">Hapus</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {paginatedBundles.map((bc) => {
                            const prod = state.products.find((p) => p.id === bc.componentProductId);
                            return (
                              <tr key={bc.id} className="hover:bg-zinc-50/80 transition-colors">
                                <td className="py-3 pl-5 pr-3 font-mono font-semibold text-teal-700 whitespace-nowrap">
                                  {bc.bundleSku}
                                </td>
                                <td className="py-3 px-3 text-zinc-800">
                                  {prod ? (
                                    <>
                                      <span className="font-medium">{prod.name}</span>{' '}
                                      <span className="font-mono text-[11px] text-zinc-500">({prod.sku})</span>
                                    </>
                                  ) : (
                                    <span className="text-zinc-400 font-mono">{bc.componentProductId}</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono font-semibold text-zinc-900 tabular whitespace-nowrap">
                                  {bc.qtyPerBundle}×
                                </td>
                                <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBundleComponent(bc)}
                                    title="Hapus komponen"
                                    className="inline-flex items-center justify-center p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          {(state.bundles ?? []).length === 0 && (
                            <tr>
                              <td colSpan={4} className="py-12 text-center text-zinc-400">
                                <div className="inline-flex flex-col items-center gap-1.5">
                                  <Layers className="w-5 h-5 text-zinc-300" />
                                  <span>Belum ada mapping SKU bundling.</span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <TablePagination
                      totalItems={(state.bundles ?? []).length}
                      page={bundlePage}
                      pageSize={bundlePageSize}
                      onPageChange={setBundlePage}
                      onPageSizeChange={setBundlePageSize}
                      itemLabel="mapping"
                    />
                  </>
                )}

                {/* SUB-TAB C: LOG MUTASI KELUAR */}
                {stockSubTab === 'mutations' && (
                  <>
                    <div className="px-4 sm:px-5 py-3 bg-zinc-50/60 border-b border-zinc-200 flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[220px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={mutationSearch}
                          onChange={(e) => setMutationSearch(e.target.value)}
                          placeholder="Cari resi, SKU, produk, atau admin"
                          className="w-full h-8 pl-8 pr-3 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                      {mutationSearch && (
                        <button
                          type="button"
                          onClick={() => setMutationSearch('')}
                          className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 transition-colors cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>

                    <div className="max-h-[520px] overflow-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-200">
                          <tr className="text-zinc-500 whitespace-nowrap">
                            <th className="py-2.5 pl-5 pr-3 font-medium">Waktu</th>
                            <th className="py-2.5 px-3 font-medium">Produk &amp; SKU</th>
                            <th className="py-2.5 px-3 text-right font-medium w-20">Qty</th>
                            <th className="py-2.5 px-3 font-medium">Resi</th>
                            <th className="py-2.5 pl-3 pr-5 font-medium">Admin &amp; Catatan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {paginatedMutations.map((m) => (
                            <tr key={m.id} className="hover:bg-zinc-50/80 transition-colors">
                              <td className="py-3 pl-5 pr-3 text-zinc-500 whitespace-nowrap font-mono text-[11px]">
                                {m.createdAt}
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-medium text-zinc-900">{m.productName}</div>
                                <div className="text-[11px] text-zinc-500 font-mono mt-0.5">{m.sku}</div>
                              </td>
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md border font-mono font-semibold tabular ${
                                    m.type === 'masuk'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                                      : m.type === 'penyesuaian'
                                        ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                        : 'bg-rose-50 text-rose-700 border-rose-200/80'
                                  }`}
                                >
                                  {m.type === 'masuk' ? '+' : '-'}
                                  {m.quantity}
                                </span>
                              </td>
                              <td className="py-3 px-3 font-mono text-zinc-700 whitespace-nowrap">
                                {m.referenceTracking || '—'}
                              </td>
                              <td className="py-3 pl-3 pr-5 text-zinc-600">
                                <div className="font-medium text-zinc-800">{m.adminName}</div>
                                <div className="text-[11px] text-zinc-400">{m.note}</div>
                              </td>
                            </tr>
                          ))}
                          {paginatedMutations.length === 0 && (
                            <tr>
                              <td colSpan={5} className="py-12 text-center text-zinc-400">
                                Belum ada log mutasi stok.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <TablePagination
                      totalItems={filteredMutations.length}
                      page={mutationPage}
                      pageSize={mutationPageSize}
                      onPageChange={setMutationPage}
                      onPageSizeChange={setMutationPageSize}
                      itemLabel="mutasi"
                    />
                  </>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: RIWAYAT & AUDIT / MANIFEST SERAH TERIMA KURIR */}
          {activeTab === 'audit' && (
            <section className="bg-white border border-zinc-200 rounded-2xl shadow-xs overflow-hidden">
              {/* Printable Manifest Header */}
              <div className="hidden print-only border-b border-zinc-300 pb-3 mb-3">
                <div className="text-lg font-semibold text-zinc-900">
                  Manifest Serah Terima Kurir — GudangKita
                </div>
                <div className="text-xs text-zinc-600 mt-1">
                  Dicetak: {nowWibLabel()} · Periode: {auditWindowLabel} · Platform:{' '}
                  {auditPlatformFilter === 'all'
                    ? 'Semua'
                    : PLATFORM_LABEL[auditPlatformFilter] || auditPlatformFilter}{' '}
                  · Ekspedisi: {auditExpedisiFilter === 'all' ? 'Semua' : auditExpedisiFilter} · Total Paket Terverifikasi:{' '}
                  {manifestStats.totalPackages} ({manifestStats.totalUnits} unit)
                </div>
              </div>

              {/* Clean Summary + Action Row */}
              <div className="p-4 sm:px-5 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-4 no-print">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      <span>Paket siap serah terima</span>
                    </div>
                    <div className="text-2xl font-semibold text-zinc-900 font-mono tabular mt-0.5">
                      {manifestStats.totalPackages}
                    </div>
                  </div>
                  <div className="h-8 w-px bg-zinc-200 hidden sm:block" />
                  <div>
                    <div className="text-xs text-zinc-500">Total botol / unit</div>
                    <div className="text-2xl font-semibold text-zinc-900 font-mono tabular mt-0.5">
                      {manifestStats.totalUnits}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak Manifest</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Ekspor CSV</span>
                  </button>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="px-4 sm:px-5 py-3 bg-zinc-50/60 border-b border-zinc-200 space-y-2.5 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Cari resi, pembeli, atau admin"
                      className="w-full h-8 pl-8 pr-3 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <select
                    value={auditPlatformFilter}
                    onChange={(e) => setAuditPlatformFilter(e.target.value)}
                    aria-label="Filter platform manifest"
                    className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-teal-600"
                  >
                    <option value="all">Semua platform</option>
                    <option value="shopee">Shopee</option>
                    <option value="tiktok_shop">TikTok Shop</option>
                    <option value="tokopedia">Tokopedia</option>
                    <option value="lazada">Lazada</option>
                    <option value="whatsapp">WhatsApp</option>
                  </select>
                  <select
                    value={auditExpedisiFilter}
                    onChange={(e) => setAuditExpedisiFilter(e.target.value)}
                    aria-label="Filter ekspedisi manifest"
                    className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-teal-600"
                  >
                    <option value="all">Semua ekspedisi</option>
                    <option value="-">Kurir marketplace</option>
                    {expedisiOptions.map((exp) => (
                      <option key={exp} value={exp}>
                        {exp}
                      </option>
                    ))}
                  </select>
                  {hasAuditFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuditSearch('');
                        setAuditPlatformFilter('all');
                        setAuditExpedisiFilter('all');
                        setAuditFromDate('');
                        setAuditFromTime('');
                        setAuditToDate('');
                        setAuditToTime('');
                      }}
                      className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reset Semua</span>
                    </button>
                  )}
                </div>

                {/* Preset & Cut-Off Tanggal / Jam Pick Up Kurir */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([
                      {
                        label: 'Hari ini',
                        active:
                          auditFromDate === wibYmd(0) &&
                          auditToDate === wibYmd(0) &&
                          !auditFromTime &&
                          !auditToTime,
                        apply: () => {
                          const t = wibYmd(0);
                          setAuditFromDate(t);
                          setAuditFromTime('');
                          setAuditToDate(t);
                          setAuditToTime('');
                        },
                      },
                      {
                        label: 'Sblm 14:00',
                        active:
                          auditFromDate === wibYmd(0) &&
                          auditToDate === wibYmd(0) &&
                          auditFromTime === '00:00' &&
                          auditToTime === '14:00',
                        apply: () => {
                          const t = wibYmd(0);
                          setAuditFromDate(t);
                          setAuditFromTime('00:00');
                          setAuditToDate(t);
                          setAuditToTime('14:00');
                        },
                      },
                      {
                        label: 'Stlh 14:00 (Besok)',
                        active:
                          auditFromDate === wibYmd(0) &&
                          auditToDate === wibYmd(0) &&
                          auditFromTime === '14:01' &&
                          auditToTime === '23:59',
                        apply: () => {
                          const t = wibYmd(0);
                          setAuditFromDate(t);
                          setAuditFromTime('14:01');
                          setAuditToDate(t);
                          setAuditToTime('23:59');
                        },
                      },
                      {
                        label: 'Shift 14:01–14:00',
                        active:
                          auditFromDate === wibYmd(1) &&
                          auditToDate === wibYmd(0) &&
                          auditFromTime === '14:01' &&
                          auditToTime === '14:00',
                        apply: () => {
                          setAuditFromDate(wibYmd(1));
                          setAuditFromTime('14:01');
                          setAuditToDate(wibYmd(0));
                          setAuditToTime('14:00');
                        },
                      },
                      {
                        label: 'Semua tanggal',
                        active: !auditFromDate && !auditToDate,
                        apply: () => {
                          setAuditFromDate('');
                          setAuditFromTime('');
                          setAuditToDate('');
                          setAuditToTime('');
                        },
                      },
                    ]).map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={p.apply}
                        className={`h-7 px-2.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          p.active
                            ? 'bg-zinc-900 text-white'
                            : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <input
                      type="date"
                      value={auditFromDate}
                      onChange={(e) => setAuditFromDate(e.target.value)}
                      aria-label="Dari tanggal manifest"
                      className="h-7 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 focus:outline-none focus:border-teal-600"
                    />
                    <input
                      type="time"
                      value={auditFromTime}
                      onChange={(e) => setAuditFromTime(e.target.value)}
                      aria-label="Dari jam manifest"
                      className="h-7 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 focus:outline-none focus:border-teal-600"
                    />
                    <span className="text-zinc-400">–</span>
                    <input
                      type="date"
                      value={auditToDate}
                      onChange={(e) => setAuditToDate(e.target.value)}
                      aria-label="Sampai tanggal manifest"
                      className="h-7 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 focus:outline-none focus:border-teal-600"
                    />
                    <input
                      type="time"
                      value={auditToTime}
                      onChange={(e) => setAuditToTime(e.target.value)}
                      aria-label="Sampai jam manifest"
                      className="h-7 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-700 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                </div>
              </div>

              {/* Screen Table (Paginated + Bounded Scroll) */}
              <div className="max-h-[540px] overflow-auto no-print">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-zinc-50 border-b border-zinc-200">
                    <tr className="text-zinc-500 whitespace-nowrap">
                      <th className="py-2.5 pl-5 pr-3 font-medium">Resi &amp; Pembeli</th>
                      <th className="py-2.5 px-3 font-medium">Platform &amp; Ekspedisi</th>
                      <th className="py-2.5 px-3 min-w-[220px] font-medium">Isi Paket</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 pl-3 pr-5 font-medium">Admin &amp; Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {paginatedAudit.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-zinc-400">
                          <div className="space-y-2">
                            <div>Belum ada riwayat verifikasi atau pembatalan pada rentang waktu ini.</div>
                            {(auditFromDate || auditToDate) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAuditFromDate('');
                                  setAuditFromTime('');
                                  setAuditToDate('');
                                  setAuditToTime('');
                                }}
                                className="inline-flex items-center px-3 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
                              >
                                Tampilkan semua tanggal
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedAudit.map((o) => (
                        <tr key={o.id} className="hover:bg-zinc-50/80 transition-colors">
                          <td className="py-3 pl-5 pr-3 max-w-[220px]">
                            <div className="font-mono font-semibold text-zinc-900 truncate">
                              {o.trackingNumber || o.orderId}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate mt-0.5">{o.buyerName}</div>
                          </td>
                          <td className="py-3 px-3 text-zinc-700 whitespace-nowrap">
                            <div className="font-medium text-zinc-900">{PLATFORM_LABEL[o.platform]}</div>
                            <div className="text-[11px] text-zinc-500 mt-0.5">
                              {o.expedisi === '-' ? 'Kurir marketplace' : o.expedisi}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-zinc-700 min-w-[220px] max-w-[360px]">
                            <div className="space-y-1">
                              {o.items.map((it) => (
                                <div key={it.id} className="tabular leading-snug line-clamp-2">
                                  <span className="text-zinc-800">{it.productName}</span>{' '}
                                  <span className="font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                                    ({it.scannedQty}/{it.requiredQty})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border whitespace-nowrap ${
                                STATUS_META[o.status].badge
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${STATUS_META[o.status].dot}`} />
                              <span>{STATUS_META[o.status].label}</span>
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-5 text-zinc-600 whitespace-nowrap">
                            <div className="font-medium text-zinc-800">{o.verifiedBy || '—'}</div>
                            <div className="text-[11px] text-zinc-400 font-mono mt-0.5">{o.verifiedAt || '—'}</div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <TablePagination
                totalItems={filteredAudit.length}
                page={auditPage}
                pageSize={auditPageSize}
                onPageChange={setAuditPage}
                onPageSizeChange={setAuditPageSize}
                itemLabel="riwayat"
              />

              {/* Full Unpaginated Table strictly for Print Manifest */}
              <table className="hidden print-table w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-300 text-zinc-700">
                    <th className="py-2 px-2 font-semibold">#</th>
                    <th className="py-2 px-2 font-semibold">No. Resi &amp; Pembeli</th>
                    <th className="py-2 px-2 font-semibold">Platform / Ekspedisi</th>
                    <th className="py-2 px-2 font-semibold">Isi Paket</th>
                    <th className="py-2 px-2 font-semibold">Status</th>
                    <th className="py-2 px-2 font-semibold">Admin &amp; Waktu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {printableManifest.map((o, idx) => (
                    <tr key={`print-${o.id}`}>
                      <td className="py-2 px-2 font-mono tabular">{idx + 1}</td>
                      <td className="py-2 px-2">
                        <div className="font-mono font-semibold">{o.trackingNumber || o.orderId}</div>
                        <div className="text-[11px] text-zinc-600">{o.buyerName}</div>
                      </td>
                      <td className="py-2 px-2">
                        <div>{PLATFORM_LABEL[o.platform]}</div>
                        <div className="text-[11px] text-zinc-600">{o.expedisi}</div>
                      </td>
                      <td className="py-2 px-2">
                        {o.items.map((it) => (
                          <div key={`pi-${it.id}`} className="tabular">
                            {it.productName} ({it.scannedQty}/{it.requiredQty})
                          </div>
                        ))}
                      </td>
                      <td className="py-2 px-2">{STATUS_META[o.status].label}</td>
                      <td className="py-2 px-2">
                        <div>{o.verifiedBy || '—'}</div>
                        <div className="text-[11px] text-zinc-600">{o.verifiedAt || '—'}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Printable Signature Block */}
              <div className="hidden print-grid pt-10 grid-cols-2 gap-12 text-xs text-zinc-700">
                <div className="text-center">
                  <div className="mb-16 font-semibold">Diserahkan oleh (Admin Gudang)</div>
                  <div className="border-t border-zinc-400 pt-1">( {adminName || '_______________'} )</div>
                </div>
                <div className="text-center">
                  <div className="mb-16 font-semibold">Diterima oleh (Kurir Ekspedisi)</div>
                  <div className="border-t border-zinc-400 pt-1">( ___________________ )</div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
