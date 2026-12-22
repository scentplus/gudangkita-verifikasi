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

type ActiveTab = 'verify' | 'orders' | 'stock' | 'audit';

const PLATFORM_LABEL: Record<string, string> = {
  shopee: 'Shopee',
  tiktok_shop: 'TikTok Shop',
  tokopedia: 'Tokopedia',
  lazada: 'Lazada',
  whatsapp: 'WhatsApp',
};

const STATUS_META: Record<VerificationStatus, { label: string; badge: string }> = {
  unprocessed: {
    label: 'Belum Diproses',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  pending: {
    label: 'Siap Verifikasi',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  verified: {
    label: 'Terverifikasi',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  cancelled: {
    label: 'Dibatalkan',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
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

  // Filter Daftar Pesanan & Audit
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | VerificationStatus>('pending');
  const [orderPlatformFilter, setOrderPlatformFilter] = useState<string>('all');
  const [orderExpedisiFilter, setOrderExpedisiFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [auditPlatformFilter, setAuditPlatformFilter] = useState<string>('all');
  const [auditExpedisiFilter, setAuditExpedisiFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [syncFromDate, setSyncFromDate] = useState<string>(() => wibYmd(2));
  const [syncToDate, setSyncToDate] = useState<string>(() => wibYmd(0));
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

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
    return state.orders.filter((o) => {
      if (o.status !== 'verified' && o.status !== 'cancelled') return false;
      if (auditPlatformFilter !== 'all' && o.platform !== auditPlatformFilter) return false;
      if (auditExpedisiFilter !== 'all' && (o.expedisi || '-') !== auditExpedisiFilter) return false;
      if (!q) return true;
      return (
        o.trackingNumber.toLowerCase().includes(q) ||
        o.orderId.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        (o.verifiedBy || '').toLowerCase().includes(q)
      );
    });
  }, [state.orders, auditPlatformFilter, auditExpedisiFilter, auditSearch]);

  const manifestStats = useMemo(() => {
    const verifiedRows = filteredAudit.filter((o) => o.status === 'verified');
    const totalPackages = verifiedRows.length;
    const totalUnits = verifiedRows.reduce(
      (sum, o) => sum + o.items.reduce((s, it) => s + Math.max(0, it.requiredQty), 0),
      0,
    );
    return { totalPackages, totalUnits };
  }, [filteredAudit]);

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
        text: `Pesanan ${found.orderId} belum diproses / belum memiliki nomor resi dari Gurita.`,
      });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'cancelled') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `TOLAK PAKET! Pesanan ${found.trackingNumber} (${found.buyerName}) sudah DIBATALKAN pembeli.`,
      });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'verified') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `Resi ${found.trackingNumber} sudah TERVERIFIKASI oleh ${found.verifiedBy} (${found.verifiedAt}).`,
      });
      trackingRef.current?.focus();
      return;
    }

    playFeedback('step', soundOn);
    setActiveOrderId(found.id);
    setBanner({
      kind: 'info',
      text: `Resi ${found.trackingNumber} aktif. Scan barcode fisik produk satu per satu.`,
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
              supervisorOverride: isOverride,
              overrideReason: isOverride ? reason : undefined,
              items: o.items.map((it) => ({ ...it, scannedQty: it.requiredQty })),
            }
          : o,
      );

      return {
        products: nextProducts,
        orders: nextOrders,
        mutations: [...newMutations, ...prev.mutations],
      };
    });

    void syncCompleteVerification(order.id, pic, isOverride, reason || undefined);
    playFeedback('complete', soundOn);
    setBanner({
      kind: 'ok',
      text: `SELESAI! Resi ${order.trackingNumber} terverifikasi oleh ${pic}. Stok alokasi pesanan otomatis berkurang.`,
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
        text: `SALAH VARIAN! Barcode "${code}" tidak ada dalam pesanan ${activeOrder.trackingNumber}.`,
      });
      productRef.current?.focus();
      return;
    }

    const targetItem = activeOrder.items[itemIdx];
    if (targetItem.scannedQty >= targetItem.requiredQty) {
      playFeedback('error', soundOn);
      setBanner({
        kind: 'err',
        text: `JUMLAH BERLEBIH! "${targetItem.productName}" sudah lengkap (${targetItem.scannedQty}/${targetItem.requiredQty}).`,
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
    const cloudId = await syncInsertProduct({ sku, name, variant: 'Produk Jadi', barcode, stock: qty });
    setState((prev) => ({
      ...prev,
      products: [
        {
          id: cloudId || `prod-${Date.now()}`,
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

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: number; badgeCls?: string }[] = [
    {
      id: 'verify',
      label: 'Verifikasi Admin',
      icon: <ScanBarcode className="w-4 h-4 shrink-0" />,
      badge: stats.pending,
      badgeCls: 'bg-amber-100 text-amber-800',
    },
    {
      id: 'orders',
      label: 'Daftar Pesanan',
      icon: <ListChecks className="w-4 h-4 shrink-0" />,
      badge: stats.unprocessed > 0 ? stats.unprocessed : undefined,
      badgeCls: 'bg-slate-200 text-slate-700',
    },
    {
      id: 'stock',
      label: 'Stok Alokasi Pesanan',
      icon: <Boxes className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'audit',
      label: 'Riwayat & Audit',
      icon: <ClipboardList className="w-4 h-4 shrink-0" />,
      badge: stats.verified,
      badgeCls: 'bg-emerald-100 text-emerald-800',
    },
  ];

  const pageMeta: Record<ActiveTab, { title: string; subtitle: string }> = {
    verify: {
      title: 'Stasiun Verifikasi Pesanan',
      subtitle: 'Scan nomor resi lalu verifikasi fisik barcode botol sebelum paket ke Meja Packing.',
    },
    orders: {
      title: 'Daftar Pesanan & Status',
      subtitle: 'Pisahkan pesanan Belum Diproses, Siap Verifikasi, Terverifikasi, dan Dibatalkan.',
    },
    stock: {
      title: 'Stok Alokasi Pesanan',
      subtitle: 'Stok fisik parfum siap jual yang dialokasikan untuk pemenuhan pesanan & log mutasi keluar per resi.',
    },
    audit: {
      title: 'Riwayat & Audit Verifikasi',
      subtitle: 'Catatan pesanan yang sudah selesai diverifikasi atau dibatalkan pembeli.',
    },
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-64 flex-col border-r border-slate-200 bg-white shrink-0 justify-between">
        <div className="p-4 space-y-6">
          <div className="flex items-center gap-3 px-2 pt-1">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Warehouse className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-slate-900 leading-tight">
                GudangKita
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                Verifikasi Pesanan
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Operasional Admin
            </div>
            {navItems.map((n) => {
              const active = activeTab === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setActiveTab(n.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {n.icon}
                    <span>{n.label}</span>
                  </span>
                  {typeof n.badge === 'number' && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular ${
                        active ? 'bg-white/20 text-white' : n.badgeCls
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

        <div className="p-4 border-t border-slate-100 space-y-3">
          <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-[11px]">
            <span className="text-slate-500 font-medium">Database</span>
            <span
              className={`font-bold ${isSupabaseConfigured ? 'text-emerald-700' : 'text-amber-700'}`}
            >
              {isSupabaseConfigured ? 'Supabase Aktif' : 'Mode Lokal'}
            </span>
          </div>
          <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs">
            <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              aria-label="Nama Admin"
              className="w-full bg-transparent font-semibold text-slate-800 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Sesi</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200">
          <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <PackageCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 truncate">
                  {pageMeta[activeTab].title}
                </h1>
                <p className="hidden sm:block text-[11px] text-slate-500 truncate">
                  {pageMeta[activeTab].subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleToggleSound}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                  soundOn
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{soundOn ? 'Beep ON' : 'Mute'}</span>
              </button>
              <button
                type="button"
                onClick={handleResetDemo}
                title="Reset data demo"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Reset</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mobile Horizontal Nav */}
          <nav className="lg:hidden flex items-center gap-1 px-3 pb-2 overflow-x-auto border-t border-slate-100 pt-2">
            {navItems.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setActiveTab(n.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  activeTab === n.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {n.icon}
                <span>{n.label}</span>
              </button>
            ))}
          </nav>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* TAB 1: VERIFIKASI ADMIN (MATCHING SCAN PESANAN REFERENCE) */}
          {activeTab === 'verify' && (
            <div className="space-y-5">
              {/* Top Card: Scan Pesanan (2 inline inputs) */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
                <h2 className="text-base font-extrabold text-slate-900 text-center">
                  Scan Pesanan
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      openOrderByTracking(trackingInput);
                    }}
                  >
                    <label
                      htmlFor="vp-resi-input"
                      className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      Nomor Resi / Paket
                    </label>
                    <input
                      ref={trackingRef}
                      id="vp-resi-input"
                      type="text"
                      value={trackingInput}
                      onChange={(e) => setTrackingInput(e.target.value)}
                      placeholder="Harap Isi Nomor Resi / Nomor"
                      autoFocus
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500"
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
                      className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      SKU Gudang
                    </label>
                    <input
                      ref={productRef}
                      id="vp-sku-input"
                      type="text"
                      value={productInput}
                      onChange={(e) => setProductInput(e.target.value)}
                      placeholder="Scan SKU / QR Produk"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500"
                    />
                  </form>
                </div>

                {/* Quick demo chips */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-400">Uji resi:</span>
                    {pendingQueue.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => openOrderByTracking(o.trackingNumber)}
                        className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono font-semibold text-slate-700 cursor-pointer"
                      >
                        {o.trackingNumber}
                      </button>
                    ))}
                  </div>
                  {activeOrder && activeOrder.status === 'pending' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-400">Simulasi botol:</span>
                      {state.products.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => scanProductBarcode(p.barcode)}
                          className="px-2 py-0.5 rounded-md border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100 text-indigo-800 font-medium cursor-pointer"
                        >
                          {p.sku}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {banner && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                      banner.kind === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : banner.kind === 'err'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-slate-100 border-slate-200 text-slate-800'
                    }`}
                  >
                    {banner.kind === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    ) : banner.kind === 'err' ? (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                    ) : (
                      <ScanBarcode className="w-4 h-4 shrink-0 text-slate-600" />
                    )}
                    <span>{banner.text}</span>
                  </div>
                )}
              </section>

              {/* Bottom 2-Column Split: Scan Saat Ini (Left) & Riwayat Pemeriksaan (Right) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
                {/* Left: Scan Saat Ini */}
                <section className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col min-h-[420px]">
                  <div className="p-5 border-b border-slate-100 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-slate-900">Scan Saat Ini</h3>
                      {activeOrder && activeOrder.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => setOverrideOpen((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                          <span>Override</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Nomor Resi
                        </div>
                        <div className="font-mono font-extrabold text-indigo-700 mt-0.5 truncate">
                          {activeOrder ? activeOrder.trackingNumber || activeOrder.orderId : '--'}
                        </div>
                      </div>
                      {activeOrder && (
                        <span
                          className={`px-2.5 py-1 rounded-full border text-[11px] font-bold shrink-0 ${STATUS_META[activeOrder.status].badge}`}
                        >
                          {STATUS_META[activeOrder.status].label}
                        </span>
                      )}
                    </div>
                  </div>

                  {overrideOpen && activeOrder && activeOrder.status === 'pending' && (
                    <div className="px-5 py-3 bg-amber-50/70 border-b border-amber-200 text-xs space-y-2">
                      <div className="font-bold text-amber-900">Konfirmasi Manual Supervisor</div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                          placeholder="Alasan (mis. barcode botol rusak)"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-slate-900"
                        />
                        <button
                          type="button"
                          disabled={!overrideReason.trim()}
                          onClick={() => completeOrder(activeOrder, true, overrideReason.trim())}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold cursor-pointer"
                        >
                          Sahkan
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="bg-slate-50 border-b border-slate-100 px-5 py-2.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <span>SKU</span>
                    <span>Jumlah</span>
                  </div>

                  {!activeOrder ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                      <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                        <ScanBarcode className="w-6 h-6" />
                      </div>
                      <div className="text-sm font-bold text-slate-800">Tidak Ada Riwayat Scan</div>
                      <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
                        Harap hubungkan Scanner ke Komputer &amp; Scan Paket terlebih dahulu untuk mulai memproses inventaris.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 flex-1 overflow-y-auto">
                      {activeOrder.items.map((it) => {
                        const done = it.scannedQty >= it.requiredQty;
                        return (
                          <div
                            key={it.id}
                            className={`px-5 py-3.5 flex items-center justify-between gap-3 ${
                              done ? 'bg-emerald-50/50' : 'bg-white'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-xs font-bold text-slate-900 truncate">
                                {it.sku}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {it.productName}
                              </div>
                            </div>
                            <span
                              className={`px-3 py-1 rounded-lg font-mono text-xs font-extrabold tabular shrink-0 ${
                                done
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 text-slate-900 border border-slate-200'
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
                <section className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col min-h-[420px]">
                  <div className="p-5 border-b border-slate-100">
                    <h3 className="text-sm font-extrabold text-slate-900">Riwayat Pemeriksaan</h3>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-3">
                      Sudah Diperiksa
                    </div>
                    <div className="text-4xl font-extrabold text-indigo-700 tabular leading-none mt-1">
                      {stats.verified}
                    </div>
                  </div>

                  <div className="overflow-x-auto flex-1">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 px-4 w-10">#</th>
                          <th className="py-2.5 px-3">Nomor Resi</th>
                          <th className="py-2.5 px-3">SKU</th>
                          <th className="py-2.5 px-4 text-right">Total Jumlah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {state.orders
                          .filter((o) => o.status === 'verified')
                          .map((o, idx) => {
                            const skuList = o.items.map((i) => i.sku).join(', ');
                            const totalQty = o.items.reduce((sum, i) => sum + i.requiredQty, 0);
                            return (
                              <tr
                                key={o.id}
                                onClick={() => setActiveOrderId(o.id)}
                                className="hover:bg-slate-50 cursor-pointer"
                              >
                                <td className="py-3 px-4 text-slate-400 tabular">{idx + 1}</td>
                                <td className="py-3 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                  {o.trackingNumber}
                                </td>
                                <td className="py-3 px-3 font-mono text-slate-600 max-w-[180px] truncate">
                                  {skuList}
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular">
                                  {totalQty}
                                </td>
                              </tr>
                            );
                          })}
                        {stats.verified === 0 && (
                          <tr>
                            <td colSpan={4} className="py-10 text-center text-slate-400">
                              Belum ada pesanan yang selesai diperiksa.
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

          {/* TAB 2: DAFTAR PESANAN (DENGAN PEMISAHAN STATUS) */}
          {activeTab === 'orders' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {([
                    { id: 'pending', label: `Siap Verifikasi (${stats.pending})` },
                    { id: 'unprocessed', label: `Belum Diproses (${stats.unprocessed})` },
                    { id: 'verified', label: `Terverifikasi (${stats.verified})` },
                    { id: 'cancelled', label: `Dibatalkan (${stats.cancelled})` },
                    { id: 'all', label: `Semua (${state.orders.length})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setOrderStatusFilter(tab.id)}
                      className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                        orderStatusFilter === tab.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <input
                      type="date"
                      value={syncFromDate}
                      onChange={(e) => setSyncFromDate(e.target.value)}
                      aria-label="Tanggal awal"
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                    />
                    <span className="text-slate-400">s.d.</span>
                    <input
                      type="date"
                      value={syncToDate}
                      onChange={(e) => setSyncToDate(e.target.value)}
                      aria-label="Tanggal akhir"
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={syncingOrders}
                    onClick={handleSyncOrders}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-xs font-semibold text-indigo-800 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingOrders ? 'animate-spin' : ''}`} />
                    <span>{syncingOrders ? 'Menarik...' : 'Tarik Pesanan'}</span>
                  </button>
                  <select
                    value={orderPlatformFilter}
                    onChange={(e) => setOrderPlatformFilter(e.target.value)}
                    aria-label="Filter platform"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    <option value="all">Semua Platform</option>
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
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    <option value="all">Semua Ekspedisi</option>
                    <option value="-">Kurir marketplace (-)</option>
                    {expedisiOptions.map((exp) => (
                      <option key={exp} value={exp}>
                        {exp}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Cari resi / order / pembeli..."
                      className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs w-52"
                    />
                  </div>
                </div>
              </div>

              {syncNotice && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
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

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 whitespace-nowrap">
                      <th className="py-3 pl-4 pr-3">No. Resi &amp; Order</th>
                      <th className="py-3 px-3">Platform &amp; Ekspedisi</th>
                      <th className="py-3 px-3 min-w-[180px]">Isi Paket</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 pl-3 pr-4 text-right w-28">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOrders.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-400">
                          Tidak ada pesanan pada filter status ini.
                        </td>
                      </tr>
                    ) : (
                      filteredOrders.map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50/70 align-middle">
                          <td className="py-3 pl-4 pr-3 max-w-[210px]">
                            <div className="font-mono font-bold text-slate-900 truncate">
                              {o.trackingNumber || 'Belum ada resi'}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {o.buyerName} • <span className="font-mono">{o.orderId}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-700 whitespace-nowrap max-w-[150px]">
                            <div className="font-medium">{PLATFORM_LABEL[o.platform]}</div>
                            <div className={`text-[11px] truncate ${o.expedisi === '-' ? 'text-slate-400' : 'text-slate-500'}`}>
                              {o.expedisi === '-' ? 'Kurir marketplace' : o.expedisi}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-700 min-w-[180px] max-w-[300px]">
                            <div className="space-y-1">
                              {o.items.map((it) => (
                                <div key={it.id} className="tabular leading-snug line-clamp-2">
                                  <span className="font-medium text-slate-800">{it.productName}</span>{' '}
                                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                    ({it.scannedQty}/{it.requiredQty})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border whitespace-nowrap ${
                                STATUS_META[o.status].badge
                              }`}
                            >
                              {STATUS_META[o.status].label}
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap w-28">
                            {o.status === 'pending' ? (
                              <button
                                type="button"
                                onClick={() => openOrderByTracking(o.trackingNumber)}
                                className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Buka Scan
                              </button>
                            ) : o.status === 'unprocessed' ? (
                              <span className="text-[11px] text-slate-400 whitespace-nowrap">Proses di Gurita dulu</span>
                            ) : (
                              <span className="text-[11px] text-slate-500 whitespace-nowrap">{o.verifiedBy || '-'}</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB 3: STOK ALOKASI PESANAN */}
          {activeTab === 'stock' && (
            <div className="space-y-5">
              {/* 3 Ringkasan Stok ala BigSeller */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Tersedia (Siap Jual)
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-700 tabular mt-1">
                    {allocatedStock.totalAvailable}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Fisik dikurangi pesanan aktif
                  </div>
                </div>
                <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                    Dialokasikan (Terkunci)
                  </div>
                  <div className="text-2xl font-extrabold text-amber-700 tabular mt-1">
                    {allocatedStock.totalAllocated}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Pesanan Belum Diproses &amp; Siap Verifikasi
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Fisik Gudang (On-Hand)
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 tabular mt-1">
                    {stats.totalStock}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Berkurang saat scan verifikasi selesai
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8">
                <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">Master Stok Alokasi Pesanan</h2>
                    <div className="flex items-center gap-2 text-xs">
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleImportProductsCsv}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={syncingProducts}
                        onClick={handleSyncProductsFromPI}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingProducts ? 'animate-spin' : ''}`} />
                        <span>{syncingProducts ? 'Menarik...' : 'Tarik SKU'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadProductTemplate}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Template CSV</span>
                      </button>
                      <button
                        type="button"
                        disabled={importingCsv}
                        onClick={() => csvInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-indigo-800 font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{importingCsv ? 'Mengimpor...' : 'Import CSV'}</span>
                      </button>
                    </div>
                  </div>

                  {csvNotice && (
                    <div
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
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
                  <form onSubmit={handleAddProduct} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                    <input
                      type="text"
                      required
                      value={newSku}
                      onChange={(e) => setNewSku(e.target.value)}
                      placeholder="SKU / QR Produk"
                      className="sm:col-span-4 min-w-0 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Nama Produk Jadi"
                      className="sm:col-span-4 min-w-0 px-3 py-2 rounded-lg border border-slate-200"
                    />
                    <div className="sm:col-span-4 flex items-center gap-1.5 min-w-0">
                      <input
                        type="number"
                        min="0"
                        required
                        value={newStock}
                        onChange={(e) => setNewStock(e.target.value)}
                        className="w-16 shrink-0 px-2 py-2 rounded-lg border border-slate-200 tabular font-semibold text-center"
                      />
                      <button
                        type="submit"
                        className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  </form>

                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 whitespace-nowrap">
                          <th className="py-2.5 px-3.5">Produk &amp; SKU / QR</th>
                          <th className="py-2.5 px-3 text-right">Tersedia</th>
                          <th className="py-2.5 px-3 text-right">Dialokasikan</th>
                          <th className="py-2.5 px-3.5 text-right">Fisik</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {state.products.map((p) => {
                          const locked = allocatedStock.byId.get(p.id) ?? 0;
                          const available = p.stock - locked;
                          const shortage = available < 0;
                          return (
                            <tr key={p.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-3.5">
                                <div className="font-bold text-slate-900">{p.name}</div>
                                <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>
                              </td>
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md border font-mono font-bold tabular ${
                                    shortage
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  }`}
                                >
                                  {Math.max(0, available)}
                                </span>
                                {shortage && (
                                  <div className="text-[10px] font-semibold text-rose-600 mt-0.5">
                                    Kurang {Math.abs(available)}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md border font-mono font-bold tabular ${
                                    locked > 0
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-slate-50 text-slate-400 border-slate-200'
                                  }`}
                                >
                                  {locked}
                                </span>
                              </td>
                              <td className="py-3 px-3.5 text-right whitespace-nowrap">
                                <span className="inline-block px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono font-bold text-slate-900 tabular">
                                  {p.stock}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                        {state.products.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-10 text-center text-slate-400">
                              Belum ada data SKU. Tambahkan manual, Tarik SKU, atau gunakan Import CSV di atas.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Mapping SKU Bundling */}
                <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 mt-5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-indigo-600" />
                      <span>Mapping SKU Bundling</span>
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Pecah 1 SKU paket (mis. twinpack) menjadi botol fisik komponennya agar stok <strong>Dialokasikan</strong> &amp; potongan saat scan akurat.
                    </p>
                  </div>

                  {bundleNotice && (
                    <div
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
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

                  <form onSubmit={handleAddBundleComponent} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                    <input
                      type="text"
                      required
                      value={bundleSkuInput}
                      onChange={(e) => setBundleSkuInput(e.target.value)}
                      placeholder="SKU Bundling (mis. SP-TWINPACK-01)"
                      className="sm:col-span-4 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                    <select
                      required
                      value={bundleCompId}
                      onChange={(e) => setBundleCompId(e.target.value)}
                      className="sm:col-span-5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-800"
                    >
                      <option value="">Pilih Komponen Botol Fisik...</option>
                      {state.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                    </select>
                    <div className="sm:col-span-3 flex gap-1.5">
                      <input
                        type="number"
                        min="1"
                        required
                        value={bundleQtyInput}
                        onChange={(e) => setBundleQtyInput(e.target.value)}
                        title="Qty per 1 paket"
                        className="w-16 px-2.5 py-2 rounded-lg border border-slate-200 tabular font-semibold"
                      />
                      <button
                        type="submit"
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Simpan</span>
                      </button>
                    </div>
                  </form>

                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 whitespace-nowrap">
                          <th className="py-2.5 px-3.5">SKU Bundling</th>
                          <th className="py-2.5 px-3.5">Komponen Botol Fisik</th>
                          <th className="py-2.5 px-3 text-right">Qty / Paket</th>
                          <th className="py-2.5 px-3 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(state.bundles ?? []).map((bc) => {
                          const prod = state.products.find((p) => p.id === bc.componentProductId);
                          return (
                            <tr key={bc.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3.5 font-mono font-bold text-indigo-700 whitespace-nowrap">
                                {bc.bundleSku}
                              </td>
                              <td className="py-2.5 px-3.5 text-slate-800">
                                {prod ? (
                                  <>
                                    <span className="font-semibold">{prod.name}</span>{' '}
                                    <span className="font-mono text-[11px] text-slate-500">({prod.sku})</span>
                                  </>
                                ) : (
                                  <span className="text-slate-400 font-mono">{bc.componentProductId}</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular whitespace-nowrap">
                                {bc.qtyPerBundle}×
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBundleComponent(bc)}
                                  title="Hapus komponen"
                                  className="inline-flex items-center justify-center p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {(state.bundles ?? []).length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-8 text-center text-slate-400">
                              Belum ada mapping SKU bundling.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              <div className="lg:col-span-4">
                <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Log Mutasi Keluar Otomatis</h2>
                    <p className="text-[11px] text-slate-500">
                      Tercatat otomatis setiap kali pesanan lolos verifikasi Divisi Admin.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[460px] overflow-y-auto">
                    {state.mutations.map((m) => (
                      <div key={m.id} className="p-3.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{m.productName}</span>
                          <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono font-bold tabular">
                            -{m.quantity}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Resi: {m.referenceTracking || '-'} • Oleh: {m.adminName}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {m.note} • {m.createdAt}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
              </div>
            </div>
          )}

          {/* TAB 4: RIWAYAT & AUDIT / MANIFEST SERAH TERIMA KURIR */}
          {activeTab === 'audit' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              {/* Printable Manifest Header */}
              <div className="hidden print-only border-b border-slate-300 pb-3 mb-3">
                <div className="text-lg font-extrabold text-slate-900">
                  Manifest Serah Terima Kurir — GudangKita
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  Dicetak: {nowWibLabel()} • Platform: {auditPlatformFilter === 'all' ? 'Semua' : PLATFORM_LABEL[auditPlatformFilter] || auditPlatformFilter} • Ekspedisi: {auditExpedisiFilter === 'all' ? 'Semua' : auditExpedisiFilter} • Total Paket Terverifikasi: {manifestStats.totalPackages} ({manifestStats.totalUnits} unit)
                </div>
              </div>

              {/* Manifest Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 no-print">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Paket Siap Serah Terima
                  </div>
                  <div className="text-xl font-extrabold text-emerald-800 tabular mt-0.5">
                    {manifestStats.totalPackages}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Total Botol / Unit
                  </div>
                  <div className="text-xl font-extrabold text-slate-900 tabular mt-0.5">
                    {manifestStats.totalUnits}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Filter Platform
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1 truncate">
                    {auditPlatformFilter === 'all' ? 'Semua Platform' : PLATFORM_LABEL[auditPlatformFilter] || auditPlatformFilter}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Filter Ekspedisi
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1 truncate">
                    {auditExpedisiFilter === 'all' ? 'Semua Ekspedisi' : auditExpedisiFilter}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={auditPlatformFilter}
                    onChange={(e) => setAuditPlatformFilter(e.target.value)}
                    aria-label="Filter platform manifest"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    <option value="all">Semua Platform</option>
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
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    <option value="all">Semua Ekspedisi</option>
                    <option value="-">Kurir marketplace (-)</option>
                    {expedisiOptions.map((exp) => (
                      <option key={exp} value={exp}>
                        {exp}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Cari resi / pembeli / admin..."
                      className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs w-56"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak Manifest</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Ekspor CSV</span>
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">No. Resi &amp; Order</th>
                      <th className="py-3 px-4">Platform / Ekspedisi</th>
                      <th className="py-3 px-4">Isi Paket</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Admin &amp; Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAudit.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-slate-900">{o.trackingNumber}</div>
                          <div className="text-[11px] text-slate-500">{o.buyerName}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div>{PLATFORM_LABEL[o.platform]}</div>
                          <div className="text-[11px] text-slate-500">{o.expedisi}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {o.items.map((it) => (
                            <div key={it.id} className="tabular">
                              {it.productName} ({it.scannedQty}/{it.requiredQty})
                            </div>
                          ))}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border ${
                              STATUS_META[o.status].badge
                            }`}
                          >
                            {STATUS_META[o.status].label}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div className="font-semibold text-slate-800">{o.verifiedBy || '-'}</div>
                          <div className="text-[11px] text-slate-400">{o.verifiedAt || '-'}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Printable Signature Block */}
              <div className="hidden print-only pt-10 grid grid-cols-2 gap-12 text-xs text-slate-700">
                <div className="text-center">
                  <div className="mb-16 font-semibold">Diserahkan oleh (Admin Gudang)</div>
                  <div className="border-t border-slate-400 pt-1">( {adminName || '_______________'} )</div>
                </div>
                <div className="text-center">
                  <div className="mb-16 font-semibold">Diterima oleh (Kurir Ekspedisi)</div>
                  <div className="border-t border-slate-400 pt-1">( ___________________ )</div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
