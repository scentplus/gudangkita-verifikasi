import React, { useState } from 'react';
import { Warehouse, Eye, EyeOff, Lock, User as UserIcon, Mail, AlertCircle, Loader2 } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export interface AuthSession {
  username: string;
  email?: string;
  userId?: string;
  mode: 'supabase' | 'local';
  loggedInAt: number;
  lastActiveAt: number;
}

const AUTH_STORAGE_KEY = 'gudangkita_verifikasi_auth_v1';
export const SESSION_TIMEOUT_MS = 15 * 60 * 1000;

const EXPECTED_USER = (import.meta.env.VITE_ADMIN_USERNAME as string | undefined)?.trim() || 'admin';
const EXPECTED_PASS = (import.meta.env.VITE_ADMIN_PASSWORD as string | undefined) || 'Gudangkita2026';

export function loadAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (typeof parsed.username !== 'string' || !parsed.username.trim()) return null;

    // Jika Supabase aktif, tolak sesi lokal lama agar wajib login lewat Supabase Auth
    if (isSupabaseConfigured && parsed.mode !== 'supabase') {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    const now = Date.now();
    const loggedInAt = typeof parsed.loggedInAt === 'number' ? parsed.loggedInAt : now;
    const lastActiveAt = typeof parsed.lastActiveAt === 'number' ? parsed.lastActiveAt : loggedInAt;

    if (now - lastActiveAt > SESSION_TIMEOUT_MS) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      if (isSupabaseConfigured && supabase) {
        void supabase.auth.signOut();
      }
      return null;
    }

    return {
      username: parsed.username,
      email: parsed.email,
      userId: parsed.userId,
      mode: parsed.mode === 'supabase' ? 'supabase' : 'local',
      loggedInAt,
      lastActiveAt,
    };
  } catch {
    return null;
  }
}

export function saveAuthSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function touchAuthSession(): AuthSession | null {
  const session = loadAuthSession();
  if (!session) return null;
  const updated: AuthSession = { ...session, lastActiveAt: Date.now() };
  saveAuthSession(updated);
  return updated;
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore
  }
  if (isSupabaseConfigured && supabase) {
    void supabase.auth.signOut();
  }
}

interface LoginPageProps {
  onLoginSuccess: (session: AuthSession) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const idTrim = identifier.trim();
    if (!idTrim || !password) {
      setError(
        isSupabaseConfigured
          ? 'Email admin dan password wajib diisi.'
          : 'Username dan password wajib diisi.',
      );
      return;
    }

    if (isSupabaseConfigured && supabase) {
      setSubmitting(true);
      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: idTrim,
        password,
      });
      setSubmitting(false);

      if (authErr || !data.user) {
        setError(
          authErr?.message?.toLowerCase().includes('invalid')
            ? 'Email atau password salah. Pastikan akun admin sudah terdaftar di Supabase Authentication.'
            : authErr?.message || 'Gagal masuk ke sistem.',
        );
        return;
      }

      const email = data.user.email || idTrim;
      const metaName =
        (data.user.user_metadata?.full_name as string | undefined)?.trim() ||
        (data.user.user_metadata?.name as string | undefined)?.trim() ||
        email.split('@')[0];

      const now = Date.now();
      const session: AuthSession = {
        username: metaName,
        email,
        userId: data.user.id,
        mode: 'supabase',
        loggedInAt: now,
        lastActiveAt: now,
      };
      saveAuthSession(session);
      onLoginSuccess(session);
      return;
    }

    // Fallback mode lokal (hanya jika Supabase belum dikonfigurasi)
    if (idTrim.toLowerCase() !== EXPECTED_USER.toLowerCase() || password !== EXPECTED_PASS) {
      setError('Username atau password salah. Silakan periksa kembali.');
      return;
    }
    const now = Date.now();
    const session: AuthSession = {
      username: idTrim,
      mode: 'local',
      loggedInAt: now,
      lastActiveAt: now,
    };
    saveAuthSession(session);
    onLoginSuccess(session);
  };

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-6">
      <div className="w-full max-w-sm bg-white border border-zinc-200 rounded-2xl p-6 shadow-xs space-y-6">
        <div className="space-y-3">
          <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center">
            <Warehouse className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
              GudangKita Verifikasi
            </h1>
            <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
              {isSupabaseConfigured
                ? 'Masuk menggunakan akun Divisi Admin untuk memulai scan resi & verifikasi paket'
                : 'Masuk dengan akun Divisi Admin untuk mode lokal'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label htmlFor="gk-username" className="block font-medium text-zinc-700 mb-1.5">
              {isSupabaseConfigured ? 'Email admin' : 'Username'}
            </label>
            <div className="relative">
              {isSupabaseConfigured ? (
                <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              ) : (
                <UserIcon className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
              <input
                id="gk-username"
                type={isSupabaseConfigured ? 'email' : 'text'}
                autoComplete={isSupabaseConfigured ? 'email' : 'username'}
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={isSupabaseConfigured ? 'admin@scentplus.id' : 'Username'}
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-900 font-medium placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 transition-colors"
              />
            </div>
          </div>

          <div>
            <label htmlFor="gk-password" className="block font-medium text-zinc-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gk-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Kata sandi"
                className="w-full h-10 pl-9 pr-10 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-900 font-medium placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-10 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white font-semibold text-xs transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? 'Memverifikasi...' : 'Masuk'}</span>
          </button>
        </form>

        <div className="pt-3 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${isSupabaseConfigured ? 'bg-emerald-500' : 'bg-amber-500'}`}
            />
            <span>{isSupabaseConfigured ? 'Supabase Auth' : 'Mode lokal'}</span>
          </span>
          <span>Auto-logout 15 menit</span>
        </div>
      </div>
    </div>
  );
};
