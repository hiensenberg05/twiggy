import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import type {
  AppPage,
  CartAddon,
  CartItem,
  ChatMessage,
  Dish,
  McpToken,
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
  apiCreateMcpToken,
  apiFetchCart,
  apiFetchMcpTokens,
  apiFetchOrders,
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
  setStoredJwt,
  subscribeOrderStream,
} from './lib/api';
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
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile>(() =>
    readStorage('twiggy_profile', DEFAULT_PROFILE),
  );
  const [cart, setCart] = useState<CartItem[]>(() => readStorage('twiggy_cart', []));
  const [savedIds, setSavedIds] = useState<string[]>(() =>
    readStorage('twiggy_saved', ['R001']),
  );
  const [orders, setOrders] = useState<Order[]>(() => readStorage('twiggy_orders', []));
  const [tokens, setTokens] = useState<McpToken[]>(() => readStorage('twiggy_tokens', []));
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MSG]);
  const [isThinking, setIsThinking] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const previewLockRef = useRef(false);
  const placeOrderLockRef = useRef(false);
  const activeStreamsRef = useRef<Map<string, () => void>>(new Map());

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

  useEffect(() => {
    if (page === 'cart' || page === 'chat') {
      void syncCartFromBackend();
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
    }
  }, [page, restaurants.length, dishes.length]);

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
    };
  }, []);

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

  const confirmOrder = async (extraApproved: boolean) => {
    if (!confirmation || cart.length === 0 || placeOrderLockRef.current) return;
    placeOrderLockRef.current = true;
    setIsPlacingOrder(true);
    try {
      const restName = cart[0].restaurant.name;
      const placed = await apiPlaceOrder(profile, confirmation.confirmationId, extraApproved);
      void restName;
      setCart([]);
      setConfirmation(null);
      await syncOrdersFromBackend();
      setPage('orders');
      notify(`Order ${placed.order_id} placed! Click "Track Live in Chat" whenever you want.`);
    } catch (err) {
      notify(err instanceof Error ? `Order blocked: ${err.message}` : 'Failed to place order.');
    } finally {
      placeOrderLockRef.current = false;
      setIsPlacingOrder(false);
    }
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
            city: creds.city || profile.city,
            address: profile.address,
            diet: creds.diet || profile.diet,
            allergens: profile.allergens,
            budget: profile.budget,
          })
        : await apiLogin({ email: creds.email, password: creds.password });

    const nextProfile: UserProfile = {
      ...profile,
      name: res.name,
      email: res.email,
      city: creds.city || profile.city,
      diet: creds.diet || profile.diet,
      loggedIn: true,
    };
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
    setProfile((prev) => ({ ...prev, loggedIn: false }));
    setCart([]);
    setOrders([]);
    setTokens([]);
    setConfirmation(null);
    notify('Logged out cleanly.');
  };

  const sendMessage = async (text: string) => {
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsThinking(true);

    try {
      const reply = await apiSendGenieChat({
        profile,
        message: text,
        history: nextHistory,
        restaurants,
      });
      setMessages((prev) => [...prev, reply]);
      await syncCartFromBackend();
      await syncOrdersFromBackend();
    } catch (err) {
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
      setIsThinking(false);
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0c0c0e] flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-7 h-7 animate-spin text-[#f0264c]" />
        <p className="text-xs font-medium">Loading 120 restaurants &amp; 3,000 dishes...</p>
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
            cart={cart}
            isThinking={isThinking}
            onSendMessage={sendMessage}
            onNewConversation={() => setMessages([WELCOME_MSG])}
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
            onSaveProfile={handleSaveProfile}
            onAuth={handleAuth}
            onLogout={handleLogout}
            onCreateToken={createToken}
            onRevokeToken={revokeToken}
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

      {/* Explicit Confirmation Modal */}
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
