import React, { useState } from 'react';
import { ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { DietType } from '../types';
import { ALL_DIETS, CITIES } from '../lib/data';
import { HERO_IMAGE } from '../lib/images';

interface AuthGatePageProps {
  onAuth: (
    mode: 'signup' | 'login',
    creds: {
      name: string;
      email: string;
      password: string;
      city?: string;
      diet?: DietType;
    },
  ) => Promise<void>;
}

export const AuthGatePage: React.FC<AuthGatePageProps> = ({ onAuth }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onAuth(mode, {
        name: name.trim() || 'Foodie',
        email: email.trim(),
        password,
        city,
        diet,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090c] text-white flex items-center justify-center p-4 sm:p-8 lg:p-12">
      <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left: Brand & Hero */}
        <div className="lg:col-span-7 space-y-6">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#f0264c] flex items-center justify-center shadow-lg shadow-[#f0264c]/30">
              <Sparkles className="w-5 h-5 text-white" />
            </span>
            <span className="font-display font-bold text-2xl tracking-tight text-white">
              Twiggy <span className="text-[#f0264c]">Genie</span>
            </span>
          </div>

          <div className="space-y-3">
            <h1 className="font-display text-4xl sm:text-5xl xl:text-6xl font-extrabold tracking-tight leading-[1.04]">
              GOOD FOOD.
              <br />
              <span className="text-[#f0264c]">SMARTER</span> ORDERING.
            </h1>
            <p className="text-sm sm:text-base text-zinc-400 max-w-xl leading-relaxed">
              Sign in to browse 120 kitchens across 6 cities, order safely with our
              MCP-powered Genie AI assistant, or connect your account to Claude Desktop.
            </p>
          </div>

          <div className="hidden sm:block relative rounded-3xl overflow-hidden border border-[#24242f] bg-[#131318] shadow-2xl">
            <img
              src={HERO_IMAGE}
              alt="Twiggy Genie feast"
              className="w-full h-56 xl:h-64 object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/95 via-black/60 to-transparent">
              <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-200">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Diet &amp; allergen guardrails
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-[#f0264c]" />
                  Live MCP server for Claude
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  Real-time order tracking
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Auth Card */}
        <div className="lg:col-span-5">
          <div className="rounded-3xl bg-[#121217] border border-[#262632] p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex p-1 rounded-full bg-[#1a1a22] border border-[#282834]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 rounded-full text-xs font-semibold transition-colors ${
                  mode === 'login' ? 'bg-[#f0264c] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                }}
                className={`flex-1 py-2 rounded-full text-xs font-semibold transition-colors ${
                  mode === 'signup' ? 'bg-[#f0264c] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Sign up
              </button>
            </div>

            <div>
              <h2 className="font-display text-xl font-bold text-white">
                {mode === 'login' ? 'Welcome back' : 'Create your account'}
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                {mode === 'login'
                  ? 'Log in to access Twiggy Genie, your cart, and MCP tokens.'
                  : 'Secured with Argon2id + JWT in Neon PostgreSQL.'}
              </p>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">Full Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aarav Mehta"
                    className="w-full px-4 py-2.5 rounded-xl bg-[#0c0c10] border border-[#282834] text-sm text-white outline-none focus:border-[#f0264c]"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-4 py-2.5 rounded-xl bg-[#0c0c10] border border-[#282834] text-sm text-white outline-none focus:border-[#f0264c]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300">Password</label>
                <input
                  required
                  minLength={6}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-4 py-2.5 rounded-xl bg-[#0c0c10] border border-[#282834] text-sm text-white outline-none focus:border-[#f0264c]"
                />
              </div>

              {mode === 'signup' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0c0c10] border border-[#282834] text-xs text-white outline-none focus:border-[#f0264c]"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0c0c10] border border-[#282834] text-xs text-white outline-none focus:border-[#f0264c]"
                    >
                      {ALL_DIETS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-50 text-sm font-semibold text-white shadow-lg shadow-[#f0264c]/25 transition-colors"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Log in to Twiggy Genie'
                    : 'Create Account & Continue'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
