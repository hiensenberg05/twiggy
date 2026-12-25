import React, { useState } from 'react';
import {
  Brain,
  Check,
  Copy,
  KeyRound,
  Network,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { Allergen, DietType, McpToken, MemoryItem, UserProfile } from '../types';
import { ALL_ALLERGENS, ALL_DIETS, CITIES } from '../lib/data';
import { apiFetchMemoryGraphHtml } from '../lib/api';

interface ProfilePageProps {
  profile: UserProfile;
  tokens: McpToken[];
  memories?: MemoryItem[];
  onSaveProfile: (next: UserProfile) => void;
  onAuth: (mode: 'signup' | 'login', creds: { name: string; email: string; password: string }) => Promise<void>;
  onLogout: () => void;
  onCreateToken: (label: string) => Promise<{ token: McpToken; rawSecret: string }>;
  onRevokeToken: (id: string) => Promise<void>;
  onDeleteMemory?: (id: string) => Promise<void>;
  onClearMemories?: () => Promise<void>;
  onImproveMemories?: () => Promise<void>;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  profile,
  tokens,
  memories = [],
  onSaveProfile,
  onAuth,
  onLogout,
  onCreateToken,
  onRevokeToken,
  onDeleteMemory,
  onClearMemories,
  onImproveMemories,
}) => {
  const [tab, setTab] = useState<'preferences' | 'memories' | 'signup' | 'login' | 'mcp'>('preferences');
  const [improvingMem, setImprovingMem] = useState(false);
  const [graphHtml, setGraphHtml] = useState<string | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);

  const openKnowledgeGraph = async () => {
    setGraphError(null);
    setLoadingGraph(true);
    try {
      const html = await apiFetchMemoryGraphHtml(profile);
      setGraphHtml(html);
    } catch (err) {
      setGraphError(err instanceof Error ? err.message : 'Could not load Cognee graph.');
    } finally {
      setLoadingGraph(false);
    }
  };
  const [draft, setDraft] = useState<UserProfile>(profile);
  const [savedToast, setSavedToast] = useState(false);

  // Auth form fields
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState(profile.email || '');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [customAllergen, setCustomAllergen] = useState('');

  // MCP Token Generator state
  const [tokenLabel, setTokenLabel] = useState('Claude Desktop');
  const [justCreatedRaw, setJustCreatedRaw] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('http://127.0.0.1:8001/mcp/');
  const [creatingToken, setCreatingToken] = useState(false);

  const toggleAllergen = (a: string) => {
    setDraft((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a],
    }));
  };

  const addCustomAllergen = () => {
    const cleaned = customAllergen.trim().toLowerCase();
    if (!cleaned) return;
    if (!draft.allergens.includes(cleaned)) {
      setDraft((prev) => ({ ...prev, allergens: [...prev.allergens, cleaned] }));
    }
    setCustomAllergen('');
  };

  const customAllergensList = draft.allergens.filter(
    (a) => !ALL_ALLERGENS.some((std) => std.id === a),
  );

  const handleSavePreferences = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveProfile(draft);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleAuthSubmit = async (e: React.FormEvent, mode: 'signup' | 'login') => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      await onAuth(mode, {
        name: authName.trim() || draft.name || 'Foodie',
        email: authEmail.trim(),
        password: authPassword,
      });
      setAuthPassword('');
      setTab('preferences');
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGenerateToken = async () => {
    setCreatingToken(true);
    try {
      const label = tokenLabel.trim() || 'External MCP Client';
      const { rawSecret } = await onCreateToken(label);
      setJustCreatedRaw(rawSecret);
    } finally {
      setCreatingToken(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const activeTokenPreview = justCreatedRaw || 'twg_live_<YOUR_GENERATED_TOKEN>';
  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${activeTokenPreview}`,
          },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-10 space-y-6">
      {/* Header + Tabs (matching mockup 8) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white">
            Your Twiggy Genie Account
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Set your dietary preferences, default budget, and connect external AI clients over MCP.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-full bg-[#16161b] border border-[#26262e] shrink-0 self-start">
          {(
            [
              { id: 'preferences', label: 'Preferences' },
              { id: 'memories', label: `Memories (${memories.length})` },
              { id: 'mcp', label: 'MCP API' },
              ...(!profile.loggedIn
                ? [
                    { id: 'signup' as const, label: 'Sign up' },
                    { id: 'login' as const, label: 'Log in' },
                  ]
                : []),
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === t.id
                  ? 'bg-[#f0264c] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
          {profile.loggedIn && (
            <button
              type="button"
              onClick={() => {
                onLogout();
                setTab('login');
              }}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-rose-300 hover:text-white hover:bg-rose-500/20 transition-colors"
            >
              Log out
            </button>
          )}
        </div>
      </div>

      {/* Preferences Tab */}
      {tab === 'preferences' && (
        <form
          onSubmit={handleSavePreferences}
          className="rounded-3xl bg-[#141418] border border-[#24242d] p-6 sm:p-8 space-y-6"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">City</label>
              <select
                value={draft.city}
                onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">
                Default Spending Budget per Meal (INR)
              </label>
              <input
                type="number"
                min={100}
                max={10000}
                value={draft.budget}
                onChange={(e) => setDraft({ ...draft, budget: Number(e.target.value) || 350 })}
                className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Delivery Address</label>
            <input
              value={draft.address}
              onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              placeholder="Flat 402, Palm Grove Residency, Indiranagar..."
              className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
            {/* Dietary Preference (all 4) */}
            <div className="space-y-2.5">
              <label className="text-xs font-semibold text-zinc-300">Dietary Preference</label>
              <div className="flex flex-wrap gap-2">
                {ALL_DIETS.map((d) => {
                  const active = draft.diet === d.id;
                  return (
                    <button
                      type="button"
                      key={d.id}
                      onClick={() => setDraft({ ...draft, diet: d.id as DietType })}
                      className={`px-3.5 py-2 rounded-full border text-xs font-medium flex items-center gap-2 transition-colors ${
                        active
                          ? 'bg-[#f0264c]/12 border-[#f0264c] text-white'
                          : 'bg-[#1a1a21] border-[#2a2a34] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full border ${
                          active ? 'bg-[#f0264c] border-[#f0264c]' : 'border-zinc-500'
                        }`}
                      />
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Allergens (all 7) */}
            <div className="space-y-2.5">
              <label className="text-xs font-semibold text-zinc-300">Allergens to Avoid</label>
              <div className="flex flex-wrap gap-2">
                {ALL_ALLERGENS.map((a) => {
                  const active = draft.allergens.includes(a.id);
                  return (
                    <button
                      type="button"
                      key={a.id}
                      onClick={() => toggleAllergen(a.id)}
                      className={`px-3.5 py-2 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'bg-[#f0264c]/12 border-[#f0264c] text-white'
                          : 'bg-[#1a1a21] border-[#2a2a34] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {active && <Check className="w-3 h-3 text-[#f0264c]" />}
                      {a.label}
                    </button>
                  );
                })}
              </div>
              {/* Add custom allergen */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  value={customAllergen}
                  onChange={(e) => setCustomAllergen(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomAllergen();
                    }
                  }}
                  placeholder="Add custom allergen (e.g. prawn, paneer, mushroom)..."
                  className="flex-1 px-3.5 py-2 rounded-xl bg-[#0e0e12] border border-[#282832] text-xs text-white placeholder-zinc-500 outline-none focus:border-[#f0264c]"
                />
                <button
                  type="button"
                  onClick={addCustomAllergen}
                  className="px-3.5 py-2 rounded-xl bg-[#1f1f27] hover:bg-[#2a2a35] border border-[#30303d] text-xs font-semibold text-white shrink-0"
                >
                  + Add
                </button>
              </div>
              {customAllergensList.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {customAllergensList.map((ca) => (
                    <button
                      type="button"
                      key={ca}
                      onClick={() => toggleAllergen(ca)}
                      className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-xs font-medium text-amber-200 flex items-center gap-1.5"
                      title="Click to remove"
                    >
                      {ca} ×
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-zinc-500">
                Custom allergens are matched against dish names in code and flagged to Genie.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-[#22222a]">
            <span className="text-xs text-emerald-400">
              {savedToast ? '✓ Preferences saved locally.' : ''}
            </span>
            <button
              type="submit"
              className="px-6 py-2.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-sm font-semibold text-white transition-colors"
            >
              Save Preferences
            </button>
          </div>
        </form>
      )}

      {/* Memories Tab (Cognee + structured preference memory) */}
      {tab === 'memories' && (
        <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-2xl bg-[#f0264c]/15 flex items-center justify-center shrink-0">
                <Brain className="w-5 h-5 text-[#f0264c]" />
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  Long-Term Conversational Memory
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Soft semantic, episodic, and conversational preferences isolated to your account.
                  Your profile diet, allergens &amp; budget always take precedence.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loadingGraph}
                onClick={() => void openKnowledgeGraph()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-400/40 text-xs font-semibold text-indigo-200 disabled:opacity-50"
              >
                <Network className="w-3.5 h-3.5" />
                {loadingGraph ? 'Loading Graph...' : 'View Knowledge Graph'}
              </button>
              {onImproveMemories && (
                <button
                  type="button"
                  disabled={improvingMem}
                  onClick={async () => {
                    setImprovingMem(true);
                    try {
                      await onImproveMemories();
                    } finally {
                      setImprovingMem(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#1f1f28] hover:bg-[#2a2a36] border border-[#2e2e3d] text-xs font-semibold text-zinc-200 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${improvingMem ? 'animate-spin' : ''}`} />
                  Improve Graph
                </button>
              )}
              {onClearMemories && memories.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearMemories()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-semibold text-rose-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              )}
            </div>
          </div>

          {graphError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300">
              {graphError}
            </div>
          )}

          {memories.length === 0 ? (
            <div className="rounded-2xl bg-[#0f0f13] border border-[#23232c] p-6 text-center space-y-1">
              <p className="text-xs font-semibold text-zinc-300">No saved conversational memories yet.</p>
              <p className="text-[11px] text-zinc-500">
                Tell Genie things like <em>&ldquo;I love crispy dosa&rdquo;</em> or{' '}
                <em>&ldquo;the biryani from Royal Spice was too oily&rdquo;</em> and it will remember across sessions.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {memories.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[#0f0f13] border border-[#24242f] p-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded-full border ${
                          m.polarity === 'dislike'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        }`}
                      >
                        {m.polarity === 'dislike' ? 'Avoid / Dislike' : 'Prefer / Like'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#1a1a22] border border-[#2d2d3a] text-zinc-300 capitalize">
                        {m.memory_type}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#1a1a22] border border-[#2d2d3a] text-zinc-400 capitalize">
                        scope: {m.scope}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#1a1a22] border border-[#2d2d3a] text-zinc-400">
                        {m.source} · {Math.round(m.confidence * 100)}%
                      </span>
                      {m.cognee_synced && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-300">
                          Cognee
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-white">{m.reason || m.text}</p>
                    <p className="text-[11px] text-zinc-500 truncate">&ldquo;{m.text}&rdquo;</p>
                  </div>
                  {onDeleteMemory && (
                    <button
                      type="button"
                      onClick={() => void onDeleteMemory(m.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-300 shrink-0 self-start sm:self-center"
                    >
                      <Trash2 className="w-3 h-3" />
                      Forget
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Embedded Live Cognee Knowledge Graph Modal */}
      {graphHtml && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
          <div className="w-full max-w-6xl h-[86vh] rounded-3xl bg-[#0e0e13] border border-[#2a2a38] shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#22222e] bg-[#121218]">
              <div className="flex items-center gap-2.5">
                <Network className="w-4 h-4 text-indigo-400" />
                <h3 className="font-display text-sm font-bold text-white">
                  Cognee Live Knowledge Graph
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-[10px] font-semibold text-indigo-300">
                  Graph · Schema · Memory · Semantic
                </span>
              </div>
              <div className="flex items-center gap-3">
                <a
                  href="https://www.cognee.ai/"
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#09090d] border border-purple-400/50 text-[10px] font-medium text-zinc-300 hover:border-purple-300 transition-colors"
                >
                  <span className="text-zinc-400">Powered by</span>
                  <svg
                    width="14"
                    height="12"
                    viewBox="0 0 28 24"
                    fill="none"
                    aria-hidden="true"
                    className="text-white"
                  >
                    <path
                      d="M2 12v-1a1.5 1.5 0 0 1 3 0v2a1.5 1.5 0 0 0 3 0V7a1.5 1.5 0 0 1 3 0v10a1.5 1.5 0 0 0 3 0V3.5a1.5 1.5 0 0 1 3 0v17a1.5 1.5 0 0 0 3 0V8.5a1.5 1.5 0 0 1 3 0v7a1.5 1.5 0 0 0 3 0V12"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span className="font-semibold tracking-tight text-white">cognee</span>
                </a>
                <button
                  type="button"
                  onClick={() => setGraphHtml(null)}
                  className="w-8 h-8 rounded-full bg-[#1f1f2a] hover:bg-[#2c2c3a] flex items-center justify-center text-zinc-300"
                  title="Close graph"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              title="Cognee Knowledge Graph"
              srcDoc={graphHtml}
              className="flex-1 w-full bg-[#0a0a0f] border-0"
              sandbox="allow-scripts allow-same-origin"
            />
          </div>
        </div>
      )}

      {/* MCP / API Token Generator Tab */}
      {tab === 'mcp' && (
        <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#f0264c]/15 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-[#f0264c]" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                External AI &amp; MCP Connection
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Generate a personal bearer token to connect Twiggy Genie&apos;s{' '}
                <code className="text-zinc-200">/mcp</code> endpoint with{' '}
                <strong className="text-white">Claude Desktop</strong>,{' '}
                <strong className="text-white">Antigravity</strong>,{' '}
                <strong className="text-white">Cursor</strong>, or MCP Inspector.
              </p>
            </div>
          </div>

          {/* Endpoint URL + Generate Token */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5 space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">MCP Endpoint URL</label>
              <input
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-xs font-mono text-zinc-200 outline-none focus:border-[#f0264c]"
              />
            </div>
            <div className="sm:col-span-4 space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">Token Label</label>
              <input
                value={tokenLabel}
                onChange={(e) => setTokenLabel(e.target.value)}
                placeholder="e.g. Claude Desktop"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-xs text-white outline-none focus:border-[#f0264c]"
              />
            </div>
            <div className="sm:col-span-3">
              <button
                disabled={creatingToken}
                onClick={handleGenerateToken}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-50 text-xs font-semibold text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingToken ? 'Generating...' : 'Generate Token'}
              </button>
            </div>
          </div>

          {/* Newly created raw token (shown once) */}
          {justCreatedRaw && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  Copy your new MCP bearer token (shown once)
                </p>
                <button
                  onClick={() => copyText('raw', justCreatedRaw)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-500/20 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30"
                >
                  {copiedKey === 'raw' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'raw' ? 'Copied' : 'Copy Token'}
                </button>
              </div>
              <code className="block text-xs font-mono text-white break-all bg-black/40 rounded-xl px-3 py-2">
                {justCreatedRaw}
              </code>
            </div>
          )}

          {/* Copyable MCP Config JSON */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300">
                Claude Desktop / Antigravity / Cursor Config (Streamable HTTP)
              </label>
              <button
                onClick={() => copyText('cfg', claudeConfig)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#1d1d24] border border-[#2f2f3a] text-[11px] font-semibold text-zinc-200 hover:bg-[#25252f]"
              >
                {copiedKey === 'cfg' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'cfg' ? 'Copied JSON' : 'Copy Config'}
              </button>
            </div>
            <pre className="rounded-2xl bg-[#0c0c0f] border border-[#24242d] p-4 text-xs font-mono text-zinc-300 overflow-x-auto">
              {claudeConfig}
            </pre>
            <p className="text-[11px] text-zinc-500">
              Connected to live FastAPI backend: <code className="text-zinc-300">POST /api/auth/mcp-token</code> stores only SHA-256 hashed metadata in Neon PostgreSQL (<code className="text-zinc-300">api_tokens</code>).
            </p>
          </div>

          {/* Active tokens list */}
          <div className="space-y-2.5 pt-2 border-t border-[#22222a]">
            <h3 className="text-xs font-semibold text-zinc-300">Your Generated Tokens</h3>
            {tokens.length === 0 ? (
              <p className="text-xs text-zinc-500">No tokens created yet.</p>
            ) : (
              <div className="space-y-2">
                {tokens.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#1a1a21] border border-[#282832]"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white flex items-center gap-2">
                        {t.label}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            t.revoked
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-emerald-500/15 text-emerald-400'
                          }`}
                        >
                          {t.revoked ? 'Revoked' : 'Active'}
                        </span>
                      </p>
                      <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        {t.prefix}•••••••• · Created {new Date(t.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    {!t.revoked && (
                      <button
                        onClick={() => onRevokeToken(t.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-300"
                      >
                        <Trash2 className="w-3 h-3" />
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sign Up / Log In tabs */}
      {(tab === 'signup' || tab === 'login') && (
        <form
          onSubmit={(e) => handleAuthSubmit(e, tab)}
          className="rounded-3xl bg-[#141418] border border-[#24242d] p-6 sm:p-8 space-y-5 max-w-lg"
        >
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              {tab === 'signup' ? 'Create your Twiggy Genie account' : 'Welcome back'}
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Connected to live FastAPI backend (Argon2id + JWT stored in Neon PostgreSQL).
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300">
              {authError}
            </div>
          )}

          {tab === 'signup' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">Full Name</label>
              <input
                required
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                placeholder="Aarav Mehta"
                className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Email</label>
            <input
              required
              type="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Password</label>
            <input
              required
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-4 py-2.5 rounded-xl bg-[#0e0e12] border border-[#282832] text-sm text-white outline-none focus:border-[#f0264c]"
            />
          </div>

          <button
            disabled={authBusy}
            type="submit"
            className="w-full py-3 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
          >
            {authBusy ? 'Please wait...' : tab === 'signup' ? 'Create Account' : 'Log In'}
          </button>
        </form>
      )}
    </div>
  );
};
