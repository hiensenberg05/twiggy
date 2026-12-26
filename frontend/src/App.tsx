import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import type {
  AppPage,
  CartAddon,
  CartItem,
  ChatMessage,
  ConversationSummary,
  Dish,
  McpToken,
  MemoryItem,
  Order,
  OrderConfirmation,
  OrderStatus,
  Restaurant,
  UserProfile,
} from './types';
import {
  calcCartTotals,
  estimateEta,
  getAllergenConflicts,
  isDishAllowedByDiet,
  loadDataset,
} from './lib/data';
import { runLocalGenie } from './lib/genieLocal';
import {
  apiAddCartItem,
  apiAdvanceOrder,
  apiCancelOrder,
  apiClearAllMemories,
  apiCreateMcpToken,
  apiDeleteConversation,
  apiDeleteMemory,
  apiFetchCart,
  apiFetchConversationMessages,
  apiFetchConversations,
  apiFetchMcpTokens,
  apiFetchMemories,
  apiFetchOrders,
  apiFetchProfile,
  apiImproveMemories,
  apiLogin,
  apiPlaceOrder,
  apiPreviewOrder,
  apiRemoveCartItem,
  apiRevokeMcpToken,
  apiSendFeedback,
  apiSendGenieChat,
  apiSignup,
  apiSyncProfile,
  apiUpdateCartQty,
  apiVoiceStt,
  apiVoiceTts,
  ensureBackendToken,
  getStoredJwt,
  setStoredJwt,
  subscribeOrderStream,
} from './lib/api';
import { VoiceWsClient, blobToBase64 } from './lib/voiceWs';
import { LiveVoiceController } from './lib/liveVoice';
import { Navbar } from './components/Navbar';
import { DishDetailModal } from './components/DishDetailModal';
import { ConfirmOrderModal } from './components/ConfirmOrderModal';
import { DiscoverPage } from './pages/DiscoverPage';
import { MenuPage } from './pages/MenuPage';
import { ChatPage } from './pages/ChatPage';
import { CartPage } from './pages/CartPage';
import { OrdersPage } from './pages/OrdersPage';
import { SavedPage } from './pages/SavedPage';
import { ProfilePage } from './pages/ProfilePage';
import { AuthGatePage } from './pages/AuthGatePage';

const DEFAULT_PROFILE: UserProfile = {
  name: 'Aarav Mehta',
  email: 'aarav@twiggy.local',
  city: 'Bengaluru',
  address: 'Flat 402, Palm Grove Residency, 12th Main Road, Indiranagar, Bengaluru 560038',
  diet: 'veg',
  allergens: ['peanut'],
  budget: 350,
  loggedIn: false,
};

const WELCOME_MSG: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  timestamp: Date.now(),
  content:
    'Hi! I am **Genie**, your Twiggy AI food companion. Tell me what you are craving—for example, *"order something spicy under ₹300"* or *"show Jain-friendly options"*. I enforce your diet and allergen rules automatically and will always show a preview before placing an order.',
};

const LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [page, setPage] = useState<AppPage>('discover');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loading, setLoading] = useState(true);
  const [authChecking, setAuthChecking] = useState(() => Boolean(getStoredJwt()));
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile>({ ...DEFAULT_PROFILE, loggedIn: false });
  const [cart, setCart] = useState<CartItem[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>(() =>
    readStorage('twiggy_saved', ['R001']),
  );
  const [orders, setOrders] = useState<Order[]>([]);
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  activeConversationIdRef.current = activeConversationId;
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MSG]);
  const [isThinking, setIsThinking] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(false);
  const [isLiveCall, setIsLiveCall] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const previewLockRef = useRef(false);
  const placeOrderLockRef = useRef(false);
  const activeStreamsRef = useRef<Map<string, () => void>>(new Map());
  const convCacheRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const chatAbortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const unlockedAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsObjectUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsGenRef = useRef(0);
  const voiceWsRef = useRef<VoiceWsClient | null>(null);
  const lastAssistantMsgIdRef = useRef<string | null>(null);
  const liveVoiceRef = useRef<LiveVoiceController | null>(null);
  const agentBusyRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  if (activeConversationId && messages.length > 0) {
    convCacheRef.current.set(activeConversationId, messages);
  }
  agentBusyRef.current = isThinking || isSpeaking || Boolean(speakingMessageId);

  const [search, setSearch] = useState('');
  const [selectedCuisine, setSelectedCuisine] = useState('All');
  const [activeDish, setActiveDish] = useState<{ dish: Dish; restaurant: Restaurant } | null>(
    null,
  );
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  useEffect(() => {
    // Only restore session if this browser tab actually has a valid live JWT
    const jwt = getStoredJwt();
    if (jwt) {
      void apiFetchProfile()
        .then((remoteProfile) => {
          setProfile(remoteProfile);
        })
        .catch(() => {
          setStoredJwt(null);
          setProfile({ ...DEFAULT_PROFILE, loggedIn: false });
        })
        .finally(() => {
          setAuthChecking(false);
        });
    } else {
      setAuthChecking(false);
    }
    loadDataset()
      .then((data) => {
        setRestaurants(data.restaurants);
        setDishes(data.dishes);
        setLoading(false);
      })
      .catch((err) => {
        setError(String(err));
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    localStorage.setItem('twiggy_profile', JSON.stringify(profile));
  }, [profile]);

  useEffect(() => {
    localStorage.setItem('twiggy_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem('twiggy_saved', JSON.stringify(savedIds));
  }, [savedIds]);

  useEffect(() => {
    localStorage.setItem('twiggy_orders', JSON.stringify(orders));
  }, [orders]);

  useEffect(() => {
    localStorage.setItem('twiggy_tokens', JSON.stringify(tokens));
  }, [tokens]);

  const syncCartFromBackend = async (rests = restaurants, allDishes = dishes) => {
    if (rests.length === 0 || allDishes.length === 0) return;
    try {
      const remote = await apiFetchCart(profile);
      const rMap = new Map(rests.map((r) => [r.id, r]));
      const dMap = new Map(allDishes.map((d) => [d.id, d]));
      const mapped: CartItem[] = [];
      for (const ri of remote.items) {
        const dish = dMap.get(ri.dish_id);
        const restaurant = rMap.get(ri.restaurant_id);
        if (!dish || !restaurant) continue;
        mapped.push({
          key: `${dish.id}|Regular|Medium|`,
          dish,
          restaurant,
          quantity: ri.quantity,
          portion: 'Regular',
          portionDelta: 0,
          spicePreference: 'Medium',
          addons: [],
          specialInstructions: '',
          unitPrice: ri.unit_price,
        });
      }
      if (mapped.length > 0 || remote.items.length === 0) {
        setCart(mapped);
      }
    } catch {
      // Backend offline — keep local cart
    }
  };

  const syncOrdersFromBackend = async (rests = restaurants, allDishes = dishes) => {
    if (rests.length === 0 || allDishes.length === 0) return;
    try {
      const remoteOrders = await apiFetchOrders(profile);
      if (remoteOrders.length === 0) return;
      const rMap = new Map(rests.map((r) => [r.id, r]));
      const dMap = new Map(allDishes.map((d) => [d.id, d]));
      const mapped: Order[] = [];
      for (const ro of remoteOrders) {
        const restaurant = rMap.get(ro.restaurant_id);
        if (!restaurant) continue;
        const items: CartItem[] = [];
        for (const oi of ro.items) {
          const dish = dMap.get(oi.dish_id);
          if (!dish) continue;
          items.push({
            key: `${dish.id}|Regular|Medium|`,
            dish,
            restaurant,
            quantity: oi.quantity,
            portion: 'Regular',
            portionDelta: 0,
            spicePreference: 'Medium',
            addons: [],
            specialInstructions: '',
            unitPrice: oi.unit_price,
          });
        }
        mapped.push({
          id: ro.order_id,
          restaurant,
          items,
          subtotal: ro.subtotal,
          deliveryFee: ro.delivery_fee,
          packagingFee: ro.packaging_fee,
          gst: ro.gst,
          total: ro.total,
          address: ro.delivery_address,
          status: ro.status as OrderStatus,
          createdAt: new Date(ro.created_at).getTime(),
          etaMinutes: ro.eta_minutes,
          confirmationId: ro.confirmation_id,
        });
      }
      setOrders(mapped);
    } catch {
      // Backend offline — keep local orders
    }
  };

  const syncConversationsFromBackend = async () => {
    if (!profile.loggedIn) return;
    try {
      const list = await apiFetchConversations(profile);
      setConversations(list);
    } catch {
      // Backend offline — keep local list
    }
  };

  const syncMemoriesFromBackend = async () => {
    if (!profile.loggedIn) return;
    try {
      const list = await apiFetchMemories(profile);
      setMemories(list);
    } catch {
      // Backend offline — keep local list
    }
  };

  useEffect(() => {
    if (page === 'cart' || page === 'chat') {
      void syncCartFromBackend();
    }
    if (page === 'chat') {
      void syncConversationsFromBackend();
    }
    if (page === 'orders') {
      void syncOrdersFromBackend();
    }
    if (page === 'profile') {
      void apiFetchMcpTokens(profile)
        .then((remoteTokens) => {
          if (remoteTokens.length > 0) setTokens(remoteTokens);
        })
        .catch(() => {});
      void syncMemoriesFromBackend();
    }
  }, [page, restaurants.length, dishes.length, profile.loggedIn]);

  const addToCart = (params: {
    dish: Dish;
    restaurant: Restaurant;
    quantity: number;
    portion: 'Regular' | 'Large' | 'Family Bowl';
    portionDelta: number;
    spicePreference: string;
    addons: CartAddon[];
    specialInstructions: string;
  }) => {
    const { dish, restaurant, quantity, portion, portionDelta, spicePreference, addons, specialInstructions } = params;
    if (!restaurant.is_open) {
      notify('Blocked: This restaurant is currently closed.');
      return false;
    }
    if (!isDishAllowedByDiet(dish, profile.diet)) {
      notify(`Blocked: Not compatible with your ${profile.diet} diet.`);
      return false;
    }
    const conflicts = getAllergenConflicts(dish, profile.allergens);
    if (conflicts.length > 0) {
      notify(`Blocked: Contains ${conflicts.join(', ')} (in your allergens).`);
      return false;
    }

    const addonsSum = addons.reduce((acc, a) => acc + a.price, 0);
    const unitPrice = dish.price + portionDelta + addonsSum;
    const key = `${dish.id}|${portion}|${spicePreference}|${addons.map((a) => a.id).sort().join(',')}`;

    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) =>
          i.key === key ? { ...i, quantity: i.quantity + quantity } : i,
        );
      }
      return [
        ...prev,
        {
          key,
          dish,
          restaurant,
          quantity,
          portion,
          portionDelta,
          spicePreference,
          addons,
          specialInstructions,
          unitPrice,
        },
      ];
    });
    // Any cart edit invalidates an active confirmation ID
    setConfirmation(null);
    void apiAddCartItem(profile, dish.id, quantity).catch(() => {
      // Keep local cart if backend is unreachable
    });
    notify(`Added ${dish.name} to cart`);
    return true;
  };

  const quickAdd = (dish: Dish, restaurant: Restaurant) => {
    addToCart({
      dish,
      restaurant,
      quantity: 1,
      portion: 'Regular',
      portionDelta: 0,
      spicePreference: dish.spice_level >= 4 ? 'Extra Spicy' : 'Medium',
      addons: [],
      specialInstructions: '',
    });
  };

  const updateQty = (key: string, delta: number) => {
    const target = cart.find((i) => i.key === key);
    const nextQty = target ? Math.max(0, target.quantity + delta) : 0;
    setCart((prev) =>
      prev
        .map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0),
    );
    setConfirmation(null);
    if (target) {
      void apiUpdateCartQty(profile, target.dish.id, nextQty).catch(() => {});
    }
  };

  const removeItem = (key: string) => {
    const target = cart.find((i) => i.key === key);
    setCart((prev) => prev.filter((i) => i.key !== key));
    setConfirmation(null);
    if (target) {
      void apiRemoveCartItem(profile, target.dish.id).catch(() => {});
    }
  };

  const toggleSave = (id: string) => {
    setSavedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const openPreviewOrder = async () => {
    if (cart.length === 0 || previewLockRef.current) return;
    previewLockRef.current = true;
    setIsPreviewing(true);
    try {
      const prev = await apiPreviewOrder(profile);
      setConfirmation({
        confirmationId: prev.confirmation_id,
        expiresAt: new Date(prev.expires_at).getTime(),
        total: prev.total,
        requiresExtraApproval: prev.requires_extra_approval,
        extraApproved: false,
      });
    } catch (err) {
      notify(err instanceof Error ? `Preview blocked: ${err.message}` : 'Failed to preview order.');
    } finally {
      previewLockRef.current = false;
      setIsPreviewing(false);
    }
  };

  useEffect(() => {
    const streams = activeStreamsRef.current;
    return () => {
      streams.forEach((abort) => abort());
      streams.clear();
      liveVoiceRef.current?.stop();
      voiceWsRef.current?.close();
    };
  }, []);

  // Connect live Voice WebSocket when user enters Genie Chat
  useEffect(() => {
    if (!profile.loggedIn || page !== 'chat') return;
    let active = true;
    const client = new VoiceWsClient((ev) => {
      if (!active) return;
      if (ev.type === 'ready') {
        setWsConnected(true);
      } else if (ev.type === 'stt') {
        if (ev.transcript) {
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: 'user',
              content: ev.transcript,
              timestamp: Date.now(),
            },
          ]);
        }
      } else if (ev.type === 'agent') {
        if (ev.conversation_id && ev.conversation_id !== activeConversationIdRef.current) {
          activeConversationIdRef.current = String(ev.conversation_id);
          setActiveConversationId(String(ev.conversation_id));
        }
        const restMap = new Map(restaurants.map((r) => [r.id, r]));
        const dishCards = (ev.dishes as Array<Dish>)
          .map((d) => {
            const r = restMap.get(d.restaurant_id);
            return r ? { dish: d, restaurant: r } : null;
          })
          .filter((x): x is { dish: Dish; restaurant: Restaurant } => Boolean(x));

        const msgId = crypto.randomUUID();
        lastAssistantMsgIdRef.current = msgId;
        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            role: 'assistant',
            timestamp: Date.now(),
            content: ev.reply,
            traceId: ev.trace_id || undefined,
            latency: {
              sttMs: ev.stt_latency_ms ?? undefined,
              agentMs: ev.latency_ms ?? undefined,
            },
            steps: ev.steps as ChatMessage['steps'],
            dishes: dishCards.length > 0 ? dishCards : undefined,
            warning: ev.warning || undefined,
          },
        ]);
        setIsThinking(false);
        void syncCartFromBackend().then(() => {
          if (ev.pending_preview?.confirmation_id) {
            setConfirmation({
              confirmationId: ev.pending_preview.confirmation_id,
              expiresAt: new Date(ev.pending_preview.expires_at).getTime(),
              total: ev.pending_preview.total,
              requiresExtraApproval: Boolean(ev.pending_preview.requires_extra_approval),
              extraApproved: false,
            });
          }
        });
        void syncOrdersFromBackend();
        void syncConversationsFromBackend();
      } else if (ev.type === 'agent_chunk') {
        const targetId = lastAssistantMsgIdRef.current;
        if (targetId) {
          setMessages((prev) =>
            prev.map((m) => (m.id === targetId ? { ...m, content: ev.text } : m)),
          );
        }
      } else if (ev.type === 'tts') {
        const targetId = ev.message_id || lastAssistantMsgIdRef.current;
        if (targetId) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === targetId
                ? { ...m, latency: { ...m.latency, ttsMs: ev.tts_latency_ms } }
                : m,
            ),
          );
          setSpeakingMessageId(targetId);
        }
        if (ttsObjectUrlRef.current) {
          URL.revokeObjectURL(ttsObjectUrlRef.current);
          ttsObjectUrlRef.current = null;
        }
        // Convert base64 WAV to Blob URL and play on the user-gesture-unlocked Audio element
        // so Chrome autoplay policy NEVER silences Live Voice responses!
        let playSrc = `data:${ev.content_type};base64,${ev.audio_base64}`;
        try {
          const bin = atob(ev.audio_base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const url = URL.createObjectURL(new Blob([bytes], { type: ev.content_type || 'audio/wav' }));
          ttsObjectUrlRef.current = url;
          playSrc = url;
        } catch {
          // fallback to data URL
        }
        const audio = unlockedAudioRef.current || new Audio();
        audio.pause();
        audio.src = playSrc;
        audio.volume = 1;
        audio.muted = false;
        audioPlayerRef.current = audio;
        setIsSpeaking(true);
        const done = () => {
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        };
        audio.onended = done;
        audio.onerror = done;
        void audio.play().catch((err) => {
          console.warn('TTS autoplay blocked:', err);
          notify('Click Speak once if your browser blocked autoplay audio.');
          done();
        });
      } else if (ev.type === 'interrupted') {
        stopAudioOnly();
        setIsThinking(false);
      } else if (ev.type === 'error') {
        setIsThinking(false);
        setIsSpeaking(false);
        setSpeakingMessageId(null);
        notify(`Voice WS error: ${ev.detail}`);
      }
    });
    voiceWsRef.current = client;

    void ensureBackendToken(profile)
      .then((jwt) => client.connect(jwt))
      .then(() => {
        if (active) setWsConnected(true);
      })
      .catch(() => {
        if (active) setWsConnected(false);
      });

    return () => {
      active = false;
      setWsConnected(false);
      client.close();
    };
  }, [profile.loggedIn, page, restaurants.length]);

  const trackOrderLiveInChat = (order: {
    orderId: string;
    restaurantName: string;
    status: OrderStatus;
    etaMinutes: number;
    total: number;
  }) => {
    if (activeStreamsRef.current.has(order.orderId)) return;

    const msgId = `live_${order.orderId}`;
    setMessages((prev) => {
      if (prev.some((m) => m.id === msgId)) return prev;
      return [
        ...prev,
        {
          id: msgId,
          role: 'assistant',
          timestamp: Date.now(),
          content: `Your order **${order.orderId}** from **${order.restaurantName}** is live! Status updates will stream right here automatically.`,
          orderEvent: order,
        },
      ];
    });

    const abort = subscribeOrderStream({
      profile,
      orderId: order.orderId,
      onStatus: (ev) => {
        const nextStatus = ev.status as OrderStatus;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId && m.orderEvent
              ? {
                  ...m,
                  orderEvent: {
                    ...m.orderEvent,
                    status: nextStatus,
                    etaMinutes: ev.eta_minutes,
                    total: ev.total,
                  },
                }
              : m,
          ),
        );
        setOrders((prev) =>
          prev.map((o) => (o.id === order.orderId ? { ...o, status: nextStatus } : o)),
        );
        if (nextStatus === 'DELIVERED' || nextStatus === 'CANCELLED') {
          activeStreamsRef.current.delete(order.orderId);
        }
      },
    });
    activeStreamsRef.current.set(order.orderId, abort);
  };

  const confirmOrder = async (extraApproved: boolean): Promise<{ orderId: string } | null> => {
    if (!confirmation || cart.length === 0 || placeOrderLockRef.current) return null;
    placeOrderLockRef.current = true;
    setIsPlacingOrder(true);
    try {
      const placed = await apiPlaceOrder(profile, confirmation.confirmationId, extraApproved);
      await syncOrdersFromBackend();
      notify(`Order ${placed.order_id} placed!`);
      return { orderId: placed.order_id };
    } catch (err) {
      notify(err instanceof Error ? `Order blocked: ${err.message}` : 'Failed to place order.');
      return null;
    } finally {
      placeOrderLockRef.current = false;
      setIsPlacingOrder(false);
    }
  };

  const finishOrderPaymentFlow = () => {
    setCart([]);
    setConfirmation(null);
    setPage('orders');
  };

  const advanceOrder = async (orderId: string) => {
    try {
      const res = await apiAdvanceOrder(profile, orderId);
      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: res.status as OrderStatus } : o)),
      );
      notify(`Order ${orderId} → ${res.status}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to advance order.');
    }
  };

  const cancelOrder = async (orderId: string) => {
    try {
      await apiCancelOrder(profile, orderId);
      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: 'CANCELLED' } : o)),
      );
      notify(`Order ${orderId} cancelled.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to cancel order.');
    }
  };

  const handleAuth = async (
    mode: 'signup' | 'login',
    creds: {
      name: string;
      email: string;
      password: string;
      city?: string;
      diet?: UserProfile['diet'];
    },
  ) => {
    const res =
      mode === 'signup'
        ? await apiSignup({
            name: creds.name,
            email: creds.email,
            password: creds.password,
            city: creds.city || 'Bengaluru',
            address: DEFAULT_PROFILE.address,
            diet: creds.diet || 'veg',
            allergens: [],
            budget: DEFAULT_PROFILE.budget,
          })
        : await apiLogin({ email: creds.email, password: creds.password });

    // Load the authenticated user's REAL profile from Neon (never inherit previous user's localStorage!)
    let nextProfile: UserProfile = {
      ...DEFAULT_PROFILE,
      name: res.name,
      email: res.email,
      city: creds.city || 'Bengaluru',
      diet: creds.diet || 'veg',
      allergens: [],
      loggedIn: true,
    };
    try {
      nextProfile = await apiFetchProfile();
    } catch {
      // fall back to auth response fields
    }
    setCart([]);
    setOrders([]);
    setConversations([]);
    setActiveConversationId(null);
    convCacheRef.current.clear();
    setMemories([]);
    setMessages([WELCOME_MSG]);
    setProfile(nextProfile);
    setPage('discover');
    await syncCartFromBackend();
    await syncOrdersFromBackend();
    try {
      const remoteTokens = await apiFetchMcpTokens(nextProfile);
      setTokens(remoteTokens);
    } catch {
      // ignore token list failure
    }
    notify(mode === 'signup' ? 'Account created & signed in!' : 'Signed in!');
  };

  const handleLogout = () => {
    setStoredJwt(null);
    localStorage.removeItem('twiggy_profile');
    localStorage.removeItem('twiggy_cart');
    localStorage.removeItem('twiggy_orders');
    localStorage.removeItem('twiggy_tokens');
    setProfile({ ...DEFAULT_PROFILE, loggedIn: false });
    setCart([]);
    setOrders([]);
    setTokens([]);
    setConversations([]);
    setActiveConversationId(null);
    convCacheRef.current.clear();
    setMemories([]);
    setMessages([WELCOME_MSG]);
    setConfirmation(null);
    notify('Logged out cleanly.');
  };

  const handleSelectConversation = async (conversationId: string) => {
    // Immediate highlight + 0ms instant switch from cache (refreshes silently from Neon)
    setActiveConversationId(conversationId);
    const cached = convCacheRef.current.get(conversationId);
    if (cached) {
      setMessages(cached.length > 0 ? cached : [WELCOME_MSG]);
    }
    try {
      const loaded = await apiFetchConversationMessages(profile, conversationId, restaurants);
      convCacheRef.current.set(conversationId, loaded);
      if (activeConversationIdRef.current === conversationId) {
        setMessages(loaded.length > 0 ? loaded : [WELCOME_MSG]);
      }
    } catch (err) {
      if (!cached) {
        notify(err instanceof Error ? `Could not load chat: ${err.message}` : 'Failed to load chat.');
      }
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    try {
      await apiDeleteConversation(profile, conversationId);
      convCacheRef.current.delete(conversationId);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setMessages([WELCOME_MSG]);
      }
      notify('Conversation deleted.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    try {
      await apiDeleteMemory(profile, memoryId);
      setMemories((prev) => prev.filter((m) => m.id !== memoryId));
      notify('Memory forgotten.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  };

  const handleClearMemories = async () => {
    try {
      await apiClearAllMemories(profile);
      setMemories([]);
      notify('All conversational memories cleared.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear memories.');
    }
  };

  const handleImproveMemories = async () => {
    try {
      const res = await apiImproveMemories(profile);
      notify(res.ok ? 'Cognee memory graph improved.' : `Improve skipped: ${res.reason || 'Cognee disabled'}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to improve memory graph.');
    }
  };

  const stopAudioOnly = () => {
    ttsGenRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
      audioPlayerRef.current.onended = null;
      audioPlayerRef.current.onerror = null;
      audioPlayerRef.current = null;
    }
    if (unlockedAudioRef.current) {
      unlockedAudioRef.current.pause();
      unlockedAudioRef.current.currentTime = 0;
    }
    if (ttsObjectUrlRef.current) {
      URL.revokeObjectURL(ttsObjectUrlRef.current);
      ttsObjectUrlRef.current = null;
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  };

  const stopAll = () => {
    liveVoiceRef.current?.stop();
    liveVoiceRef.current = null;
    setIsLiveCall(false);
    setMicLevel(0);
    voiceWsRef.current?.interrupt();
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    stopAudioOnly();
    setIsThinking(false);
    setIsRecording(false);
    notify('Interrupted & stopped.');
  };

  const toggleLiveCall = async () => {
    if (isLiveCall) {
      liveVoiceRef.current?.stop();
      liveVoiceRef.current = null;
      setIsLiveCall(false);
      setMicLevel(0);
      stopAudioOnly();
      voiceWsRef.current?.interrupt();
      notify('Live Voice call ended.');
      return;
    }

    // Unlock a reusable Audio element INSIDE the user click gesture so Chrome allows
    // async WebSocket TTS playback automatically with zero clicks needed!
    try {
      const el = unlockedAudioRef.current || new Audio();
      // Tiny silent WAV (44 bytes) unlocks playback permission cleanly
      el.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      el.muted = true;
      void el.play().then(() => {
        el.pause();
        el.muted = false;
      }).catch(() => {});
      unlockedAudioRef.current = el;
    } catch {
      // ignore
    }

    setVoiceReplyEnabled(true);
    const controller = new LiveVoiceController(
      {
        onLevel: (lvl) => setMicLevel(lvl),
        onSpeechStart: (isBargeIn) => {
          if (isBargeIn) {
            voiceWsRef.current?.interrupt();
            stopAudioOnly();
            if (chatAbortRef.current) {
              chatAbortRef.current.abort();
              chatAbortRef.current = null;
            }
            setIsThinking(false);
          }
        },
        onUtteranceReady: async (blob) => {
          // Use live socket state directly (never stale React wsConnected closure)
          if (voiceWsRef.current?.isOpen()) {
            setIsThinking(true);
            const b64 = await blobToBase64(blob);
            const sent = voiceWsRef.current.send({
              type: 'audio',
              audio_base64: b64,
              mime_type: (blob.type || 'audio/webm').split(';')[0].trim(),
              conversation_id: activeConversationIdRef.current || undefined,
              history: messagesRef.current
                .slice(-8)
                .map((m) => ({ role: m.role, content: m.content })),
              voice_reply: true,
            });
            if (sent) return;
            setIsThinking(false);
          }
          // Fallback over REST STT/TTS
          notify('Transcribing voice...');
          try {
            const stt = await apiVoiceStt(profile, blob);
            if (stt.transcript) {
              void sendMessage(stt.transcript, {
                sttMs: stt.stt_latency_ms,
                lang: stt.language_code,
              });
            }
          } catch (err) {
            notify(err instanceof Error ? `Voice error: ${err.message}` : 'Voice transcription failed.');
          }
        },
        onError: (msg) => {
          setIsLiveCall(false);
          notify(msg);
        },
      },
      () => agentBusyRef.current,
    );
    liveVoiceRef.current = controller;
    let started = true;
    await controller.start().catch(() => {
      started = false;
    });
    if (started && liveVoiceRef.current === controller) {
      setIsLiveCall(true);
      notify('Live Voice ON — just talk naturally! Interrupt anytime.');
    }
  };

  const playTtsForMessage = async (messageId: string, text: string, langCode = 'auto') => {
    // Clicking Speak on the active/loading message acts as an immediate Stop/Interrupt!
    if (speakingMessageId === messageId) {
      voiceWsRef.current?.interrupt();
      stopAudioOnly();
      return;
    }

    stopAudioOnly();
    const myGen = ttsGenRef.current;
    setSpeakingMessageId(messageId);

    // Prefer live WebSocket if connected
    if (
      wsConnected &&
      voiceWsRef.current?.send({
        type: 'tts',
        message_id: messageId,
        text,
        language_code: langCode,
      })
    ) {
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;
    try {
      const res = await apiVoiceTts(profile, text, langCode);
      if (ttsGenRef.current !== myGen || controller.signal.aborted) return;

      setIsSpeaking(true);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, latency: { ...m.latency, ttsMs: res.tts_latency_ms } }
            : m,
        ),
      );
      const audio = new Audio(`data:${res.content_type};base64,${res.audio_base64}`);
      audioPlayerRef.current = audio;
      const done = () => {
        if (ttsGenRef.current === myGen) {
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        }
      };
      audio.onended = done;
      audio.onerror = done;
      await audio.play();
    } catch (err) {
      if (ttsGenRef.current === myGen) {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
        notify(err instanceof Error ? `TTS error: ${err.message}` : 'Voice playback failed.');
      }
    }
  };

  const sendMessage = async (text: string, sttMeta?: { sttMs: number; lang: string }) => {
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsThinking(true);
    const controller = new AbortController();
    chatAbortRef.current = controller;

    try {
      const reply = await apiSendGenieChat({
        profile,
        message: text,
        history: nextHistory,
        restaurants,
        conversationId: activeConversationId,
        signal: controller.signal,
      });
      if (reply.conversationId && reply.conversationId !== activeConversationId) {
        setActiveConversationId(reply.conversationId);
      }
      const enriched: ChatMessage = sttMeta
        ? { ...reply, latency: { ...reply.latency, sttMs: sttMeta.sttMs } }
        : reply;
      setMessages((prev) => [...prev, enriched]);
      await syncCartFromBackend();
      if (reply.pendingPreview?.confirmation_id) {
        setConfirmation({
          confirmationId: reply.pendingPreview.confirmation_id,
          expiresAt: new Date(reply.pendingPreview.expires_at).getTime(),
          total: reply.pendingPreview.total,
          requiresExtraApproval: Boolean(reply.pendingPreview.requires_extra_approval),
          extraApproved: false,
        });
      }
      await syncOrdersFromBackend();
      void syncConversationsFromBackend();
      if (voiceReplyEnabled) {
        void playTtsForMessage(enriched.id, enriched.content, 'auto');
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            timestamp: Date.now(),
            content: 'Stopped before completing that request. Ask again whenever you are ready!',
          },
        ]);
        return;
      }
      const fallback = runLocalGenie({
        prompt: text,
        profile,
        restaurants,
        dishes,
        cart,
      });
      setMessages((prev) => [
        ...prev,
        {
          ...fallback,
          warning:
            fallback.warning ||
            `Live agent unreachable (${err instanceof Error ? err.message : 'offline'}), using local fallback.`,
        },
      ]);
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setIsThinking(false);
    }
  };

  const toggleRecording = async () => {
    // True barge-in: tapping Mic immediately interrupts active agent/speech
    if (!isRecording && (isSpeaking || isThinking || speakingMessageId)) {
      voiceWsRef.current?.interrupt();
      stopAudioOnly();
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      setIsThinking(false);
    }

    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        if (blob.size === 0) return;

        if (wsConnected && voiceWsRef.current) {
          setIsThinking(true);
          const b64 = await blobToBase64(blob);
          const sent = voiceWsRef.current.send({
            type: 'audio',
            audio_base64: b64,
            mime_type: blob.type || 'audio/webm',
            conversation_id: activeConversationIdRef.current || undefined,
            history: messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
            voice_reply: voiceReplyEnabled,
          });
          if (sent) return;
          setIsThinking(false);
        }

        notify('Transcribing with Sarvam STT...');
        try {
          const stt = await apiVoiceStt(profile, blob);
          if (stt.transcript) {
            void sendMessage(stt.transcript, {
              sttMs: stt.stt_latency_ms,
              lang: stt.language_code,
            });
          } else {
            notify('Could not hear speech clearly — try again.');
          }
        } catch (err) {
          notify(err instanceof Error ? `STT error: ${err.message}` : 'Transcription failed.');
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      notify('Listening... tap Mic again when done.');
    } catch {
      notify('Microphone permission denied or unavailable.');
    }
  };

  const handleFeedback = (messageId: string, traceId: string, value: 1 | 0) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, feedback: value } : m)),
    );
    void apiSendFeedback(profile, traceId, value).then(() => {
      notify(value === 1 ? 'Feedback sent (thumbs up) to Langfuse' : 'Feedback sent (thumbs down) to Langfuse');
    }).catch(() => {});
  };

  const tryGeniePrompt = (prompt: string) => {
    setPage('chat');
    void sendMessage(prompt);
  };

  const handleSaveProfile = (next: UserProfile) => {
    setProfile(next);
    void apiSyncProfile(next).catch(() => {
      // Keep local profile if backend is offline
    });
  };

  const createToken = async (label: string) => {
    try {
      const res = await apiCreateMcpToken(profile, label);
      setTokens((prev) => [res.token, ...prev]);
      notify('Live MCP token created in Neon DB!');
      return res;
    } catch {
      const rawSecret = `twg_live_${crypto.randomUUID().replace(/-/g, '')}`;
      const token: McpToken = {
        id: crypto.randomUUID(),
        label,
        prefix: rawSecret.slice(0, 14),
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        revoked: false,
      };
      setTokens((prev) => [token, ...prev]);
      notify('Backend offline — generated local placeholder token.');
      return { token, rawSecret };
    }
  };

  const revokeToken = async (id: string) => {
    setTokens((prev) => prev.map((t) => (t.id === id ? { ...t, revoked: true } : t)));
    try {
      await apiRevokeMcpToken(profile, id);
      notify('Token revoked in Neon DB.');
    } catch {
      notify('Token revoked locally.');
    }
  };

  const cartCount = cart.reduce((acc, i) => acc + i.quantity, 0);
  const subtotal = cart.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0);
  const totals = calcCartTotals(subtotal);

  if (loading || authChecking) {
    return (
      <div className="min-h-screen bg-[#0c0c0e] flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-7 h-7 animate-spin text-[#f0264c]" />
        <p className="text-xs font-medium">
          {authChecking ? 'Restoring your session...' : 'Loading 120 restaurants & 3,000 dishes...'}
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#0c0c0e] flex items-center justify-center p-6">
        <div className="max-w-md rounded-3xl bg-[#151519] border border-rose-500/30 p-6 text-center space-y-2">
          <h1 className="font-display text-lg font-bold text-white">Failed to load dataset</h1>
          <p className="text-xs text-zinc-400">{error}</p>
        </div>
      </div>
    );
  }

  if (!profile.loggedIn) {
    return <AuthGatePage onAuth={handleAuth} />;
  }

  return (
    <div className="min-h-screen bg-[#0c0c0e] text-white flex flex-col">
      <Navbar
        page={page}
        onNavigate={setPage}
        search={search}
        onSearchChange={setSearch}
        cartCount={cartCount}
        profile={profile}
      />

      <div className="flex-1">
        {page === 'discover' && (
          <DiscoverPage
            restaurants={restaurants}
            dishes={dishes}
            profile={profile}
            savedIds={savedIds}
            onToggleSave={toggleSave}
            onNavigate={setPage}
            onSelectCuisine={setSelectedCuisine}
            onSelectDish={(dish, restaurant) => setActiveDish({ dish, restaurant })}
            onTryGeniePrompt={tryGeniePrompt}
          />
        )}

        {page === 'menu' && (
          <MenuPage
            restaurants={restaurants}
            dishes={dishes}
            profile={profile}
            search={search}
            selectedCuisine={selectedCuisine}
            onSelectCuisine={setSelectedCuisine}
            savedIds={savedIds}
            onToggleSave={toggleSave}
            onSelectDish={(dish, restaurant) => setActiveDish({ dish, restaurant })}
            onQuickAdd={quickAdd}
          />
        )}

        {page === 'chat' && (
          <ChatPage
            profile={profile}
            messages={messages}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={(id) => void handleSelectConversation(id)}
            onDeleteConversation={(id) => void handleDeleteConversation(id)}
            cart={cart}
            isThinking={isThinking}
            isRecording={isRecording}
            isSpeaking={isSpeaking}
            speakingMessageId={speakingMessageId}
            wsConnected={wsConnected}
            voiceReplyEnabled={voiceReplyEnabled}
            isLiveCall={isLiveCall}
            micLevel={micLevel}
            onToggleLiveCall={() => void toggleLiveCall()}
            onToggleVoiceReply={() => setVoiceReplyEnabled((v) => !v)}
            onToggleRecording={() => void toggleRecording()}
            onStopAll={stopAll}
            onPlayTts={(id, text) => void playTtsForMessage(id, text)}
            onSendMessage={(text) => void sendMessage(text)}
            onNewConversation={() => {
              setActiveConversationId(null);
              setMessages([WELCOME_MSG]);
            }}
            onQuickAdd={quickAdd}
            onSelectDish={(dish, restaurant) => setActiveDish({ dish, restaurant })}
            onNavigate={setPage}
            onPreviewOrder={openPreviewOrder}
            onFeedback={handleFeedback}
          />
        )}

        {page === 'cart' && (
          <CartPage
            cart={cart}
            profile={profile}
            onUpdateQty={updateQty}
            onRemoveItem={removeItem}
            onPreviewOrder={openPreviewOrder}
            isPreviewing={isPreviewing}
            onNavigate={setPage}
          />
        )}

        {page === 'orders' && (
          <OrdersPage
            orders={orders}
            onAdvanceOrder={advanceOrder}
            onCancelOrder={cancelOrder}
            onTrackInChat={(order) => {
              trackOrderLiveInChat({
                orderId: order.id,
                restaurantName: order.restaurant.name,
                status: order.status,
                etaMinutes: order.etaMinutes,
                total: order.total,
              });
              setPage('chat');
            }}
            onNavigate={setPage}
          />
        )}

        {page === 'saved' && (
          <SavedPage
            restaurants={restaurants}
            savedIds={savedIds}
            onToggleSave={toggleSave}
            onSelectCuisine={setSelectedCuisine}
            onNavigate={setPage}
          />
        )}

        {page === 'profile' && (
          <ProfilePage
            profile={profile}
            tokens={tokens}
            memories={memories}
            onSaveProfile={handleSaveProfile}
            onAuth={handleAuth}
            onLogout={handleLogout}
            onCreateToken={createToken}
            onRevokeToken={revokeToken}
            onDeleteMemory={handleDeleteMemory}
            onClearMemories={handleClearMemories}
            onImproveMemories={handleImproveMemories}
          />
        )}
      </div>

      {/* Footer (hidden on full-height chat view) */}
      {page !== 'chat' && (
        <footer className="border-t border-[#1d1d24] mt-12">
          <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
            <div className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#f0264c]" />
              <span>
                <strong className="text-zinc-300">Twiggy Genie</strong> · AI-First Food Ordering
                over MCP
              </span>
            </div>
            <div className="flex items-center gap-4">
              <button onClick={() => setPage('discover')} className="hover:text-white">
                Discover
              </button>
              <button onClick={() => setPage('chat')} className="hover:text-white">
                Genie AI
              </button>
              <button onClick={() => setPage('orders')} className="hover:text-white">
                Track Order
              </button>
              <button onClick={() => setPage('profile')} className="hover:text-white">
                Profile &amp; MCP
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Dish Detail / Customize Modal */}
      {activeDish && (
        <DishDetailModal
          dish={activeDish.dish}
          restaurant={activeDish.restaurant}
          profile={profile}
          onClose={() => setActiveDish(null)}
          onAddToCart={(p) => {
            if (addToCart(p)) setActiveDish(null);
          }}
          onBuyNow={(p) => {
            if (addToCart(p)) {
              setActiveDish(null);
              setPage('cart');
            }
          }}
        />
      )}

      {/* Explicit Confirmation + Demo Payment Gateway Modal */}
      {confirmation && cart.length > 0 && (
        <ConfirmOrderModal
          restaurant={cart[0].restaurant}
          items={cart}
          totals={totals}
          profile={profile}
          confirmation={confirmation}
          isSubmitting={isPlacingOrder}
          onCancel={() => setConfirmation(null)}
          onConfirm={confirmOrder}
          onComplete={finishOrderPaymentFlow}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full bg-[#1a1a22] border border-[#f0264c]/40 shadow-xl text-xs font-medium text-white">
          {toast}
        </div>
      )}
    </div>
  );
}
