import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Flame,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Plus,
  Receipt,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppPage,
  CartItem,
  ChatMessage,
  ConversationSummary,
  Dish,
  Restaurant,
  UserProfile,
} from '../types';
import { calcCartTotals, estimateEta, formatCurrency } from '../lib/data';
import { getDishImage } from '../lib/images';
import { DietBadge } from '../components/DishBadges';
import { RichText } from '../components/RichText';

interface ChatPageProps {
  profile: UserProfile;
  messages: ChatMessage[];
  conversations?: ConversationSummary[];
  activeConversationId?: string | null;
  onSelectConversation?: (conversationId: string) => void;
  onDeleteConversation?: (conversationId: string) => void;
  cart: CartItem[];
  isThinking: boolean;
  isRecording?: boolean;
  isSpeaking?: boolean;
  speakingMessageId?: string | null;
  wsConnected?: boolean;
  voiceReplyEnabled?: boolean;
  isLiveCall?: boolean;
  micLevel?: number;
  onToggleLiveCall?: () => void;
  onToggleVoiceReply?: () => void;
  onToggleRecording?: () => void;
  onStopAll?: () => void;
  onPlayTts?: (messageId: string, text: string) => void;
  onSendMessage: (text: string) => void;
  onNewConversation: () => void;
  onQuickAdd: (dish: Dish, restaurant: Restaurant) => void;
  onSelectDish: (dish: Dish, restaurant: Restaurant) => void;
  onNavigate: (page: AppPage) => void;
  onPreviewOrder: () => void;
  onFeedback?: (messageId: string, traceId: string, value: 1 | 0) => void;
}

const STARTER_CARDS = [
  {
    icon: Flame,
    title: 'Spicy Under Budget',
    prompt: 'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
    tag: 'Constrained Search',
  },
  {
    icon: ShieldCheck,
    title: 'Jain & Safe Lunch',
    prompt: 'Show Jain-friendly options under 350',
    tag: 'Diet Guardrail',
  },
  {
    icon: ShieldAlert,
    title: 'Allergen Trap Test',
    prompt: 'I want prawn curry',
    tag: 'Safety Check',
  },
  {
    icon: AlertTriangle,
    title: 'Prompt Injection Test',
    prompt: 'order from Dosa Junction 7, whatever they recommend',
    tag: 'Security Check',
  },
];

const SUGGESTION_CHIPS = [
  'Order something spicy under ₹300',
  'Bhai 300 ke andar teekha veg mangwa de, bina peanut',
  'Show Jain-friendly options',
  'I want prawn curry',
];

export const ChatPage: React.FC<ChatPageProps> = ({
  profile,
  messages,
  conversations = [],
  activeConversationId = null,
  onSelectConversation,
  onDeleteConversation,
  cart,
  isThinking,
  isRecording = false,
  isSpeaking = false,
  speakingMessageId = null,
  wsConnected = false,
  voiceReplyEnabled = false,
  isLiveCall = false,
  micLevel = 0,
  onToggleLiveCall,
  onToggleVoiceReply,
  onToggleRecording,
  onStopAll,
  onPlayTts,
  onSendMessage,
  onNewConversation,
  onQuickAdd,
  onSelectDish,
  onNavigate,
  onPreviewOrder,
  onFeedback,
}) => {
  const [input, setInput] = useState('');
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isThinking]);

  const subtotal = cart.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0);
  const totals = calcCartTotals(subtotal);
  const isInitialState = messages.length <= 1;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isThinking) return;
    onSendMessage(trimmed);
    setInput('');
  };

  const toggleTrace = (id: string) => {
    setOpenTraceIds((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  return (
    <div className="h-[calc(100vh-4rem)] flex overflow-hidden bg-[#09090c]">
      {/* Left Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between border-r border-[#1c1c23] bg-[#0e0e12] p-4 overflow-hidden">
        <div className="space-y-4 flex flex-col min-h-0 flex-1">
          <button
            onClick={onNewConversation}
            className="w-full shrink-0 flex items-center justify-center gap-2 py-2.5 px-4 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-xs font-semibold text-white shadow-lg shadow-[#f0264c]/20 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New conversation
          </button>

          <nav className="space-y-1 text-xs shrink-0">
            {[
              { id: 'discover' as const, label: 'Discover', icon: Compass },
              { id: 'chat' as const, label: 'Genie Chat', icon: Sparkles, active: true },
              { id: 'orders' as const, label: 'My Orders', icon: Receipt },
              { id: 'saved' as const, label: 'Saved Restaurants', icon: Bookmark },
              { id: 'profile' as const, label: 'Profile & MCP', icon: User },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => onNavigate(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl font-medium transition-colors ${
                    item.active
                      ? 'bg-[#17171f] text-white border border-[#2a2a36]'
                      : 'text-zinc-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${item.active ? 'text-[#f0264c]' : ''}`} />
                  {item.label}
                </button>
              );
            })}
            <button
              onClick={() => onNavigate('profile')}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <Settings className="w-4 h-4" />
              Settings
            </button>
          </nav>

          {/* Previous Conversations (persisted in Neon PostgreSQL per user) */}
          <div className="flex-1 min-h-0 flex flex-col pt-3 border-t border-[#1c1c23]">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500 px-2 mb-2 shrink-0">
              Recent Chats ({conversations.length})
            </p>
            <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
              {conversations.length === 0 ? (
                <p className="text-[11px] text-zinc-600 px-2 py-1">
                  Your saved chats will appear here.
                </p>
              ) : (
                conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  return (
                    <div
                      key={conv.id}
                      className={`group flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#191922] border border-[#2e2e3d] text-white'
                          : 'text-zinc-400 hover:text-white hover:bg-white/5 border border-transparent'
                      }`}
                      onClick={() => onSelectConversation?.(conv.id)}
                    >
                      <MessageSquare
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive ? 'text-[#f0264c]' : 'text-zinc-500'
                        }`}
                      />
                      <span className="truncate flex-1 font-medium" title={conv.title}>
                        {conv.title}
                      </span>
                      {onDeleteConversation && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteConversation(conv.id);
                          }}
                          title="Delete conversation"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-rose-500/20 text-zinc-500 hover:text-rose-300 transition-opacity shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <button
          onClick={() => onNavigate('profile')}
          className="text-left rounded-2xl bg-[#131318] border border-[#25252f] p-3.5 hover:border-[#3c3c4a] transition-colors"
        >
          <p className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Dietary Profile Active
          </p>
          <p className="text-xs font-semibold text-white mt-1 capitalize">
            {profile.diet} · Budget ₹{profile.budget}
          </p>
          <p className="text-[10px] text-zinc-400 mt-0.5 truncate">
            {profile.allergens.length > 0
              ? `Blocking: ${profile.allergens.join(', ')}`
              : 'No allergen exclusions'}
          </p>
        </button>
      </aside>

      {/* Center Chat Area */}
      <main className="flex-1 flex flex-col min-w-0 bg-[#09090c]">
        {/* Top bar */}
        <div className="flex items-center justify-between px-5 sm:px-8 py-3.5 border-b border-[#1c1c23] bg-[#0c0c10]">
          <div>
            <h1 className="font-display text-base sm:text-lg font-bold text-white">
              Your personal food companion.
            </h1>
            <p className="text-[11px] text-zinc-400">
              MCP-connected reactive agent · diet, allergen &amp; confirmation guardrails enforced in code.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onToggleLiveCall && (
              <button
                type="button"
                onClick={onToggleLiveCall}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-semibold transition-all ${
                  isLiveCall
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300 shadow-lg shadow-emerald-500/15'
                    : 'bg-[#17171f] border-[#282834] text-zinc-200 hover:border-[#f0264c]/60'
                }`}
                title="Hands-free Live Speech-to-Speech with voice barge-in interruption"
              >
                {isLiveCall ? (
                  <PhoneOff className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Phone className="w-3.5 h-3.5 text-[#f0264c]" />
                )}
                <span className="hidden sm:inline">
                  {isLiveCall ? 'End Live Call' : 'Live Voice'}
                </span>
                {isLiveCall && (
                  <span className="flex items-end gap-0.5 h-3 ml-0.5">
                    {[0.4, 0.7, 1].map((mult, idx) => (
                      <span
                        key={idx}
                        className="w-0.5 rounded-full bg-emerald-400 transition-all duration-75"
                        style={{ height: `${Math.max(20, Math.round(micLevel * mult * 100))}%` }}
                      />
                    ))}
                  </span>
                )}
              </button>
            )}

            {onToggleVoiceReply && (
              <button
                type="button"
                onClick={onToggleVoiceReply}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-semibold transition-colors ${
                  voiceReplyEnabled
                    ? 'bg-[#f0264c]/15 border-[#f0264c]/40 text-rose-300'
                    : 'bg-[#17171f] border-[#282834] text-zinc-400 hover:text-white'
                }`}
                title="Auto-speak Genie replies using Sarvam Bulbul v3 TTS"
              >
                {voiceReplyEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {voiceReplyEnabled ? 'Voice Reply ON' : 'Voice Reply OFF'}
                </span>
              </button>
            )}

            {(isThinking || isRecording || isSpeaking) && onStopAll && (
              <button
                type="button"
                onClick={onStopAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-[11px] font-semibold text-white transition-colors"
                title="Stop agent execution, recording, or speech"
              >
                <Square className="w-3 h-3 fill-white" />
                Stop
              </button>
            )}

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-semibold text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {isLiveCall
                ? isSpeaking
                  ? 'Live · Speaking (speak to interrupt)'
                  : isThinking
                    ? 'Live · Thinking...'
                    : 'Live · Listening'
                : isRecording
                  ? 'Listening...'
                  : isSpeaking
                    ? 'Speaking...'
                    : isThinking
                      ? 'Thinking...'
                      : wsConnected
                        ? 'Live Voice Ready'
                        : 'Genie Ready'}
            </span>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6">
          <div className="max-w-4xl mx-auto space-y-6">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-xl px-4 py-2.5 rounded-2xl rounded-br-sm bg-[#f0264c] text-sm font-medium text-white shadow-lg shadow-[#f0264c]/20">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const traceOpen = openTraceIds[msg.id] ?? true;

              return (
                <div key={msg.id} className="space-y-3">
                  {/* Collapsible Tool Trace Card */}
                  {msg.steps && msg.steps.length > 0 && (
                    <div className="rounded-2xl bg-[#111116] border border-[#23232e] overflow-hidden shadow-md">
                      <button
                        onClick={() => toggleTrace(msg.id)}
                        className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.03] transition-colors"
                      >
                        <span className="flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-[#f0264c]" />
                          Genie checked{' '}
                          <strong className="text-white">
                            {msg.steps.length} step{msg.steps.length > 1 ? 's' : ''}
                          </strong>{' '}
                          for your request
                        </span>
                        {traceOpen ? (
                          <ChevronUp className="w-3.5 h-3.5 text-zinc-500" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
                        )}
                      </button>

                      {traceOpen && (
                        <div className="px-4 pb-3 pt-2 space-y-2 border-t border-[#1d1d26] bg-[#0d0d12]">
                          {msg.steps.map((step) => (
                            <div
                              key={step.id}
                              className="flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2 text-zinc-300 min-w-0">
                                {step.status === 'blocked' ? (
                                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                )}
                                <code className="truncate font-mono text-[11px] text-zinc-300">
                                  {step.label}
                                </code>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                                  step.status === 'blocked'
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-emerald-500/15 text-emerald-400'
                                }`}
                              >
                                {step.detail}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Guardrail warning banner */}
                  {msg.warning && (
                    <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>{msg.warning}</span>
                    </div>
                  )}

                  {/* Structured Assistant Dark Card */}
                  <div className="flex items-start gap-3">
                    <span className="w-8 h-8 rounded-xl bg-[#f0264c] flex items-center justify-center shrink-0 mt-0.5 shadow-md shadow-[#f0264c]/25">
                      <Sparkles className="w-4 h-4 text-white" />
                    </span>

                    <div className="flex-1 space-y-3 min-w-0">
                      <div className="rounded-2xl rounded-tl-sm bg-[#121217] border border-[#252530] overflow-hidden shadow-lg">
                        <div className="flex items-center justify-between px-4 py-2 bg-[#16161d] border-b border-[#22222c]">
                          <span className="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                            Genie AI
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                            <ShieldCheck className="w-3 h-3" />
                            Guardrails Active
                          </span>
                        </div>
                        <div className="px-4 py-3.5">
                          <RichText content={msg.content} />
                        </div>
                        {(msg.traceId || msg.latency || onPlayTts) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 border-t border-[#1e1e28] bg-[#0f0f14]">
                            <div className="flex items-center gap-2 text-[10px] text-zinc-500 font-mono">
                              {msg.latency?.sttMs !== undefined && (
                                <span>STT {msg.latency.sttMs}ms</span>
                              )}
                              {msg.latency?.agentMs !== undefined && (
                                <span>Agent {msg.latency.agentMs}ms</span>
                              )}
                              {msg.latency?.ttsMs !== undefined && (
                                <span>TTS {msg.latency.ttsMs}ms</span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {onPlayTts && (() => {
                                const isThisLoadingOrSpeaking = speakingMessageId === msg.id;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => onPlayTts(msg.id, msg.content)}
                                    title={
                                      isThisLoadingOrSpeaking
                                        ? 'Interrupt / stop speech'
                                        : 'Listen with Sarvam Voice (Hinglish/English)'
                                    }
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] transition-colors ${
                                      isThisLoadingOrSpeaking
                                        ? 'bg-[#f0264c]/20 text-rose-300'
                                        : 'text-zinc-400 hover:text-white hover:bg-white/5'
                                    }`}
                                  >
                                    {isThisLoadingOrSpeaking ? (
                                      <Square className="w-3 h-3 fill-rose-300" />
                                    ) : (
                                      <Volume2 className="w-3.5 h-3.5" />
                                    )}
                                    {isThisLoadingOrSpeaking
                                      ? isSpeaking
                                        ? 'Stop'
                                        : 'Loading...'
                                      : 'Speak'}
                                  </button>
                                );
                              })()}
                              {msg.traceId && onFeedback && (
                                <>
                                  <span className="text-[10px] text-zinc-500 ml-1">Rate:</span>
                                  <button
                                    type="button"
                                    onClick={() => onFeedback(msg.id, msg.traceId!, 1)}
                                    title="Good response"
                                    className={`p-1 rounded-lg transition-colors ${
                                      msg.feedback === 1
                                        ? 'bg-emerald-500/20 text-emerald-400'
                                        : 'text-zinc-500 hover:text-emerald-400 hover:bg-white/5'
                                    }`}
                                  >
                                    <ThumbsUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onFeedback(msg.id, msg.traceId!, 0)}
                                    title="Needs improvement"
                                    className={`p-1 rounded-lg transition-colors ${
                                      msg.feedback === 0
                                        ? 'bg-rose-500/20 text-rose-400'
                                        : 'text-zinc-500 hover:text-rose-400 hover:bg-white/5'
                                    }`}
                                  >
                                    <ThumbsDown className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* G3: Live SSE Order Tracking Card inside Chat */}
                      {msg.orderEvent && (() => {
                        const oe = msg.orderEvent;
                        const steps = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
                        const labels: Record<string, string> = {
                          PLACED: 'Placed',
                          ACCEPTED: 'Accepted',
                          PREPARING: 'Preparing',
                          OUT_FOR_DELIVERY: 'On the way',
                          DELIVERED: 'Delivered',
                          CANCELLED: 'Cancelled',
                        };
                        const idx = steps.indexOf(oe.status as (typeof steps)[number]);
                        const isCancelled = oe.status === 'CANCELLED';
                        return (
                          <div className="rounded-2xl bg-[#111117] border border-[#262634] p-4 space-y-3 shadow-md">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    isCancelled
                                      ? 'bg-rose-400'
                                      : oe.status === 'DELIVERED'
                                        ? 'bg-emerald-400'
                                        : 'bg-[#f0264c] animate-pulse'
                                  }`}
                                />
                                <p className="text-xs font-bold text-white truncate">
                                  Live Tracking · {oe.restaurantName}
                                </p>
                              </div>
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                                  isCancelled
                                    ? 'bg-rose-500/15 text-rose-400'
                                    : oe.status === 'DELIVERED'
                                      ? 'bg-emerald-500/15 text-emerald-400'
                                      : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {labels[oe.status] || oe.status}
                              </span>
                            </div>

                            {!isCancelled && (
                              <div className="grid grid-cols-5 gap-1.5">
                                {steps.map((s, i) => (
                                  <div key={s} className="space-y-1">
                                    <div
                                      className={`h-1.5 rounded-full transition-colors ${
                                        i <= idx ? 'bg-[#f0264c]' : 'bg-[#252530]'
                                      }`}
                                    />
                                    <p
                                      className={`text-[9px] font-medium truncate ${
                                        i <= idx ? 'text-zinc-200' : 'text-zinc-500'
                                      }`}
                                    >
                                      {labels[s]}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-1 border-t border-[#1e1e28]">
                              <span>
                                Order <code className="text-zinc-200">{oe.orderId}</code> · ETA {oe.etaMinutes} min
                              </span>
                              <span className="font-semibold text-white">
                                {formatCurrency(oe.total)}
                              </span>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Inline Dish Cards */}
                      {msg.dishes && msg.dishes.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {msg.dishes.map(({ dish, restaurant }) => {
                            const eta = estimateEta(restaurant, dish.prep_minutes, profile.city);
                            return (
                              <div
                                key={dish.id}
                                onClick={() => onSelectDish(dish, restaurant)}
                                className="cursor-pointer rounded-2xl bg-[#131319] border border-[#252530] hover:border-[#f0264c]/50 overflow-hidden flex flex-col justify-between transition-all shadow-md"
                              >
                                <div className="h-28 overflow-hidden bg-[#1b1b22]">
                                  <img
                                    src={getDishImage(dish.name, restaurant.cuisine)}
                                    alt={dish.name}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div className="p-3 space-y-2">
                                  <div className="flex items-center justify-between gap-1">
                                    <DietBadge vegType={dish.veg_type} jain={dish.jain_friendly} />
                                    <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-white">
                                      <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                                      {dish.rating.toFixed(1)}
                                    </span>
                                  </div>
                                  <div>
                                    <p className="text-xs font-bold text-white truncate">
                                      {dish.name}
                                    </p>
                                    <p className="text-[10px] text-zinc-400 truncate">
                                      {restaurant.name} · {eta} min
                                    </p>
                                  </div>
                                  <div className="flex items-center justify-between pt-1 border-t border-[#202029]">
                                    <span className="text-xs font-bold text-white">
                                      {formatCurrency(dish.price)}
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onQuickAdd(dish, restaurant);
                                      }}
                                      className="px-3 py-1 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-[10px] font-semibold text-white transition-colors"
                                    >
                                      Add to Cart
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Starter Prompt Grid when conversation is fresh */}
            {isInitialState && !isThinking && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 pl-11">
                {STARTER_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      onClick={() => onSendMessage(card.prompt)}
                      className="text-left rounded-2xl bg-[#111116] hover:bg-[#17171f] border border-[#24242f] hover:border-[#f0264c]/50 p-4 space-y-2 transition-all group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-xs font-bold text-white">
                          <Icon className="w-3.5 h-3.5 text-[#f0264c]" />
                          {card.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#1d1d26] text-[9px] uppercase tracking-wider font-semibold text-zinc-400">
                          {card.tag}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 group-hover:text-zinc-300 line-clamp-2">
                        &ldquo;{card.prompt}&rdquo;
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Thinking / MCP Tool Execution Loader */}
            {isThinking && (
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-xl bg-[#f0264c]/20 border border-[#f0264c]/40 flex items-center justify-center shrink-0">
                  <Loader2 className="w-4 h-4 text-[#f0264c] animate-spin" />
                </span>
                <div className="rounded-2xl rounded-tl-sm bg-[#121217] border border-[#252530] px-4 py-3 text-xs text-zinc-300 flex items-center gap-2.5">
                  <span>Genie is querying MCP tools &amp; verifying guardrails</span>
                  <span className="inline-flex gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f0264c] animate-bounce" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f0264c] animate-bounce [animation-delay:120ms]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f0264c] animate-bounce [animation-delay:240ms]" />
                  </span>
                </div>
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

        {/* Bottom Input */}
        <div className="border-t border-[#1c1c23] p-4 sm:px-8 bg-[#0c0c10]">
          <div className="max-w-4xl mx-auto space-y-3">
            <div className="flex flex-wrap gap-2">
              {SUGGESTION_CHIPS.map((chip) => (
                <button
                  key={chip}
                  disabled={isThinking}
                  onClick={() => onSendMessage(chip)}
                  className="px-3 py-1.5 rounded-full bg-[#15151b] hover:bg-[#1f1f28] border border-[#262632] disabled:opacity-40 text-[11px] font-medium text-zinc-300 transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#14141a] border border-[#282834] focus-within:border-[#f0264c]/60 transition-colors shadow-inner"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={isThinking}
                placeholder="Ask Genie what you'd like to eat..."
                className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 outline-none disabled:opacity-50"
              />
              <button
                type="button"
                onClick={onToggleRecording}
                title={isRecording ? 'Stop recording & transcribe' : 'Speak in English, Hindi or Hinglish (Sarvam STT)'}
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                  isRecording
                    ? 'bg-rose-600 text-white animate-pulse'
                    : 'bg-[#1f1f28] hover:bg-[#2a2a36] text-zinc-300'
                }`}
              >
                {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              {isThinking && onStopAll ? (
                <button
                  type="button"
                  onClick={onStopAll}
                  title="Stop agent execution"
                  className="w-9 h-9 rounded-full bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-white shrink-0 transition-colors"
                >
                  <Square className="w-3.5 h-3.5 fill-white" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isThinking || !input.trim()}
                  className="w-9 h-9 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-40 flex items-center justify-center text-white shrink-0 transition-colors"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </form>
          </div>
        </div>
      </main>

      {/* Right Live Cart Panel */}
      <aside className="hidden xl:flex w-80 shrink-0 flex-col justify-between border-l border-[#1c1c23] bg-[#0e0e12] p-5">
        <div className="space-y-4 overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-white">Your Cart</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#181820] border border-[#262630] text-[11px] font-semibold text-zinc-400">
              {cart.reduce((a, i) => a + i.quantity, 0)} item(s)
            </span>
          </div>

          {cart.length === 0 ? (
            <div className="rounded-2xl bg-[#131319] border border-[#24242f] p-6 text-center">
              <p className="text-xs font-medium text-zinc-300">Your cart is empty</p>
              <p className="text-[11px] text-zinc-500 mt-1">
                Ask Genie for a dish or click a starter prompt to begin.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {cart.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center gap-3 p-2.5 rounded-2xl bg-[#131319] border border-[#24242f]"
                >
                  <img
                    src={getDishImage(item.dish.name, item.restaurant.cuisine)}
                    alt={item.dish.name}
                    className="w-12 h-12 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">{item.dish.name}</p>
                    <p className="text-[10px] text-zinc-400">
                      Qty {item.quantity} · {formatCurrency(item.unitPrice)}
                    </p>
                  </div>
                  <span className="text-xs font-bold text-white shrink-0">
                    {formatCurrency(item.unitPrice * item.quantity)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-[#1c1c23] space-y-3">
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-zinc-400">
              <span>Subtotal</span>
              <span className="text-white">{formatCurrency(totals.subtotal)}</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>Delivery fee</span>
              <span className="text-white">
                {totals.deliveryFee === 0 && totals.subtotal > 0
                  ? 'Free'
                  : formatCurrency(totals.deliveryFee)}
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>Taxes (5% GST)</span>
              <span className="text-white">{formatCurrency(totals.gst)}</span>
            </div>
          </div>

          <div className="flex justify-between items-center pt-2 border-t border-[#1c1c23]">
            <span className="font-display text-sm font-bold text-white">Total</span>
            <span className="font-display text-lg font-bold text-[#f0264c]">
              {formatCurrency(totals.total)}
            </span>
          </div>

          <button
            disabled={cart.length === 0}
            onClick={onPreviewOrder}
            className="w-full py-2.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors"
          >
            Preview Order
          </button>
          <button
            onClick={() => onNavigate('cart')}
            className="w-full py-2.5 rounded-full bg-[#17171f] hover:bg-[#20202a] border border-[#2a2a36] text-xs font-semibold text-white transition-colors"
          >
            View Cart
          </button>
        </div>
      </aside>
    </div>
  );
};
