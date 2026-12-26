import type {
  ChatMessage,
  ConversationSummary,
  Dish,
  McpToken,
  MemoryItem,
  Restaurant,
  ToolTraceStep,
  UserProfile,
} from '../types';

const TOKEN_STORAGE_KEY = 'twiggy_auth_jwt';

export function getStoredJwt(): string | null {
  return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredJwt(token: string | null): void {
  if (token) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    // Clean up any legacy persistent token so fresh links always show Sign in / Log in
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const jwt = token ?? getStoredJwt();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (jwt) {
    headers.Authorization = `Bearer ${jwt}`;
  }
  const resp = await fetch(path, { ...options, headers });
  if (!resp.ok) {
    if (resp.status === 401 && path !== '/api/auth/login') {
      setStoredJwt(null);
    }
    let detail = `HTTP ${resp.status}`;
    try {
      const err = await resp.json();
      detail = err.detail || detail;
    } catch {
      // ignore non-json body
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

/** Ensure we have a live backend session JWT (never silently switch to an anonymous eval user). */
export async function ensureBackendToken(_profile: UserProfile): Promise<string> {
  const existing = getStoredJwt();
  if (!existing) {
    throw new Error('SESSION_EXPIRED: Please log in again.');
  }
  return existing;
}

export async function apiFetchProfile(): Promise<UserProfile> {
  const res = await apiFetch<{
    name: string;
    email: string;
    city: string;
    address: string;
    diet: UserProfile['diet'];
    allergens: string[];
    budget: number;
  }>('/api/profile', {});
  return {
    name: res.name,
    email: res.email,
    city: res.city,
    address: res.address,
    diet: res.diet,
    allergens: res.allergens || [],
    budget: res.budget,
    loggedIn: true,
  };
}

export async function apiSyncProfile(profile: UserProfile): Promise<void> {
  const token = await ensureBackendToken(profile);
  await apiFetch(
    '/api/profile',
    {
      method: 'PUT',
      body: JSON.stringify({
        name: profile.name,
        city: profile.city,
        address: profile.address,
        diet: profile.diet,
        allergens: profile.allergens,
        budget: profile.budget,
      }),
    },
    token,
  );
}

export async function apiCreateMcpToken(
  profile: UserProfile,
  label: string,
): Promise<{ token: McpToken; rawSecret: string }> {
  const jwt = await ensureBackendToken(profile);
  const res = await apiFetch<{
    id: string;
    label: string;
    prefix: string;
    token: string;
    expires_at: string;
  }>(
    '/api/auth/mcp-token',
    {
      method: 'POST',
      body: JSON.stringify({ label, expires_days: 30 }),
    },
    jwt,
  );
  return {
    rawSecret: res.token,
    token: {
      id: res.id,
      label: res.label,
      prefix: res.prefix,
      createdAt: Date.now(),
      expiresAt: new Date(res.expires_at).getTime(),
      revoked: false,
    },
  };
}

export async function apiRevokeMcpToken(profile: UserProfile, tokenId: string): Promise<void> {
  const jwt = await ensureBackendToken(profile);
  await apiFetch(`/api/auth/mcp-tokens/${tokenId}`, { method: 'DELETE' }, jwt);
}

export async function apiSendFeedback(
  profile: UserProfile,
  traceId: string,
  value: 1 | 0,
): Promise<void> {
  const jwt = await ensureBackendToken(profile);
  await apiFetch(
    '/api/agent/feedback',
    {
      method: 'POST',
      body: JSON.stringify({ trace_id: traceId, value }),
    },
    jwt,
  );
}

export async function apiSendGenieChat(params: {
  profile: UserProfile;
  message: string;
  history: ChatMessage[];
  restaurants: Restaurant[];
  conversationId?: string | null;
  signal?: AbortSignal;
}): Promise<
  ChatMessage & {
    conversationId?: string;
    conversationTitle?: string;
    pendingPreview?: {
      confirmation_id: string;
      expires_at: string;
      total: number;
      requires_extra_approval: boolean;
    } | null;
  }
> {
  const jwt = await ensureBackendToken(params.profile);
  const res = await apiFetch<{
    reply: string;
    trace_id?: string | null;
    conversation_id?: string;
    conversation_title?: string;
    latency_ms?: number;
    steps: ToolTraceStep[];
    dishes: Array<Dish & { restaurant_name?: string }>;
    warning?: string | null;
    pending_preview?: {
      confirmation_id: string;
      expires_at: string;
      total: number;
      requires_extra_approval: boolean;
    } | null;
  }>(
    '/api/agent/chat',
    {
      method: 'POST',
      body: JSON.stringify({
        message: params.message,
        conversation_id: params.conversationId || undefined,
        history: params.history.slice(-12).map((m) => {
          let content = m.content;
          if (m.role === 'assistant' && m.dishes && m.dishes.length > 0) {
            const tags = m.dishes
              .slice(0, 4)
              .map((item) => `${item.dish.id} ${item.dish.name} (@ ${item.restaurant.id} ${item.restaurant.name} ₹${item.dish.price})`)
              .join('; ');
            content = `${content}\n[Shown dishes: ${tags}]`;
          }
          return { role: m.role, content };
        }),
      }),
      signal: params.signal,
    },
    jwt,
  );

  const restMap = new Map(params.restaurants.map((r) => [r.id, r]));
  const dishCards = (res.dishes || [])
    .map((d) => {
      const restaurant = restMap.get(d.restaurant_id);
      return restaurant ? { dish: d, restaurant } : null;
    })
    .filter((x): x is { dish: Dish; restaurant: Restaurant } => Boolean(x));

  return {
    id: crypto.randomUUID(),
    role: 'assistant',
    timestamp: Date.now(),
    content: res.reply,
    traceId: res.trace_id || undefined,
    conversationId: res.conversation_id,
    conversationTitle: res.conversation_title,
    latency: res.latency_ms ? { agentMs: res.latency_ms } : undefined,
    steps: res.steps,
    dishes: dishCards.length > 0 ? dishCards : undefined,
    warning: res.warning || undefined,
    pendingPreview: res.pending_preview || null,
  };
}

export async function apiFetchConversations(profile: UserProfile): Promise<ConversationSummary[]> {
  const jwt = await ensureBackendToken(profile);
  const rows = await apiFetch<
    Array<{
      id: string;
      title: string;
      message_count: number;
      last_message: string | null;
      created_at: string;
      updated_at: string;
    }>
  >('/api/conversations', {}, jwt);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    messageCount: r.message_count,
    lastMessage: r.last_message,
    createdAt: new Date(r.created_at).getTime(),
    updatedAt: new Date(r.updated_at).getTime(),
  }));
}

export async function apiFetchConversationMessages(
  profile: UserProfile,
  conversationId: string,
  restaurants: Restaurant[],
): Promise<ChatMessage[]> {
  const jwt = await ensureBackendToken(profile);
  const rows = await apiFetch<
    Array<{
      id: string;
      conversation_id: string;
      role: 'user' | 'assistant';
      content: string;
      trace_id: string | null;
      feedback: number | null;
      metadata: {
        steps?: ToolTraceStep[];
        dishes?: Array<Dish>;
        warning?: string | null;
        latency_ms?: number;
      };
      created_at: string;
    }>
  >(`/api/conversations/${conversationId}/messages`, {}, jwt);
  const restMap = new Map(restaurants.map((r) => [r.id, r]));
  return rows.map((m) => {
    const dishCards = (m.metadata?.dishes || [])
      .map((d) => {
        const restaurant = restMap.get(d.restaurant_id);
        return restaurant ? { dish: d, restaurant } : null;
      })
      .filter((x): x is { dish: Dish; restaurant: Restaurant } => Boolean(x));
    return {
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: new Date(m.created_at).getTime(),
      traceId: m.trace_id || undefined,
      feedback: m.feedback === 1 ? 1 : m.feedback === 0 ? 0 : undefined,
      latency: m.metadata?.latency_ms ? { agentMs: m.metadata.latency_ms } : undefined,
      steps: m.metadata?.steps && m.metadata.steps.length > 0 ? m.metadata.steps : undefined,
      dishes: dishCards.length > 0 ? dishCards : undefined,
      warning: m.metadata?.warning || undefined,
    };
  });
}

export async function apiDeleteConversation(
  profile: UserProfile,
  conversationId: string,
): Promise<void> {
  const jwt = await ensureBackendToken(profile);
  await apiFetch(`/api/conversations/${conversationId}`, { method: 'DELETE' }, jwt);
}

export async function apiFetchMemories(profile: UserProfile): Promise<MemoryItem[]> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<MemoryItem[]>('/api/profile/memories', {}, jwt);
}

export async function apiDeleteMemory(profile: UserProfile, memoryId: string): Promise<void> {
  const jwt = await ensureBackendToken(profile);
  await apiFetch(`/api/profile/memories/${memoryId}`, { method: 'DELETE' }, jwt);
}

export async function apiClearAllMemories(profile: UserProfile): Promise<void> {
  const jwt = await ensureBackendToken(profile);
  await apiFetch('/api/profile/memories', { method: 'DELETE' }, jwt);
}

export async function apiImproveMemories(
  profile: UserProfile,
): Promise<{ ok: boolean; reason?: string }> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch('/api/profile/memories/improve', { method: 'POST' }, jwt);
}

export async function apiFetchMemoryGraphHtml(profile: UserProfile): Promise<string> {
  const jwt = await ensureBackendToken(profile);
  const resp = await fetch('/api/profile/memories/graph', {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  if (!resp.ok) {
    if (resp.status === 401) {
      setStoredJwt(null);
    }
    let detail = `HTTP ${resp.status}`;
    try {
      const e = await resp.json();
      detail = e.detail || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return resp.text();
}

export interface BackendCartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface BackendCartResponse {
  cart_id: string;
  restaurant_id: string | null;
  items: BackendCartItem[];
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  gst: number;
  total: number;
}

export async function apiFetchCart(profile: UserProfile): Promise<BackendCartResponse> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<BackendCartResponse>('/api/cart', {}, jwt);
}

export async function apiAddCartItem(
  profile: UserProfile,
  dishId: string,
  quantity: number,
): Promise<BackendCartResponse> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<BackendCartResponse>(
    '/api/cart/items',
    {
      method: 'POST',
      body: JSON.stringify({ dish_id: dishId, quantity }),
    },
    jwt,
  );
}

export async function apiUpdateCartQty(
  profile: UserProfile,
  dishId: string,
  quantity: number,
): Promise<BackendCartResponse> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<BackendCartResponse>(
    `/api/cart/items/${dishId}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    },
    jwt,
  );
}

export async function apiRemoveCartItem(
  profile: UserProfile,
  dishId: string,
): Promise<BackendCartResponse> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<BackendCartResponse>(`/api/cart/items/${dishId}`, { method: 'DELETE' }, jwt);
}

export async function apiFetchOrders(profile: UserProfile) {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<
    Array<{
      order_id: string;
      restaurant_id: string;
      confirmation_id: string;
      status: string;
      subtotal: number;
      delivery_fee: number;
      packaging_fee: number;
      gst: number;
      total: number;
      delivery_address: string;
      eta_minutes: number;
      created_at: string;
      items: Array<{
        dish_id: string;
        dish_name: string;
        quantity: number;
        unit_price: number;
      }>;
    }>
  >('/api/orders', {}, jwt);
}

export async function apiSignup(params: {
  name: string;
  email: string;
  password: string;
  city: string;
  address: string;
  diet: UserProfile['diet'];
  allergens: UserProfile['allergens'];
  budget: number;
}): Promise<{ token: string; user_id: string; email: string; name: string }> {
  const res = await apiFetch<{ token: string; user_id: string; email: string; name: string }>(
    '/api/auth/signup',
    { method: 'POST', body: JSON.stringify(params) },
    null,
  );
  setStoredJwt(res.token);
  return res;
}

export async function apiLogin(params: {
  email: string;
  password: string;
}): Promise<{ token: string; user_id: string; email: string; name: string }> {
  const res = await apiFetch<{ token: string; user_id: string; email: string; name: string }>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify(params) },
    null,
  );
  setStoredJwt(res.token);
  return res;
}

export async function apiFetchMcpTokens(profile: UserProfile): Promise<McpToken[]> {
  const jwt = await ensureBackendToken(profile);
  const rows = await apiFetch<
    Array<{
      id: string;
      label: string;
      prefix: string;
      revoked: boolean;
      expires_at: string;
      created_at: string;
    }>
  >('/api/auth/mcp-tokens', {}, jwt);
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    prefix: r.prefix,
    revoked: r.revoked,
    expiresAt: new Date(r.expires_at).getTime(),
    createdAt: new Date(r.created_at).getTime(),
  }));
}

export async function apiPreviewOrder(profile: UserProfile): Promise<{
  confirmation_id: string;
  expires_at: string;
  requires_extra_approval: boolean;
  total: number;
}> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch('/api/orders/preview', { method: 'POST' }, jwt);
}

export async function apiPlaceOrder(
  profile: UserProfile,
  confirmationId: string,
  extraApproved: boolean,
): Promise<{
  order_id: string;
  status: string;
  total: number;
  confirmation_id: string;
}> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch(
    '/api/orders',
    {
      method: 'POST',
      body: JSON.stringify({
        confirmation_id: confirmationId,
        extra_approved: extraApproved,
      }),
    },
    jwt,
  );
}

export async function apiAdvanceOrder(profile: UserProfile, orderId: string) {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<{ order_id: string; status: string }>(
    `/api/orders/${orderId}/advance`,
    { method: 'POST' },
    jwt,
  );
}

export async function apiCancelOrder(profile: UserProfile, orderId: string) {
  const jwt = await ensureBackendToken(profile);
  return apiFetch<{ order_id: string; status: string }>(
    `/api/orders/${orderId}/cancel`,
    { method: 'POST' },
    jwt,
  );
}

/**
 * Subscribe to GET /api/orders/{orderId}/stream (SSE) with Bearer auth header.
 * Returns an abort function to close the stream cleanly on unmount/completion.
 */
export function subscribeOrderStream(params: {
  profile: UserProfile;
  orderId: string;
  onStatus: (order: {
    order_id: string;
    restaurant_id: string;
    status: string;
    eta_minutes: number;
    total: number;
  }) => void;
  onError?: () => void;
}): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      const jwt = await ensureBackendToken(params.profile);
      const resp = await fetch(`/api/orders/${params.orderId}/stream`, {
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });
      if (!resp.ok || !resp.body) {
        params.onError?.();
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() || '';
        for (const chunk of parts) {
          const dataLine = chunk
            .split(/\r?\n/)
            .find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim());
            params.onStatus(payload);
          } catch {
            // ignore malformed SSE frame
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        params.onError?.();
      }
    }
  })();

  return () => controller.abort();
}

export async function apiVoiceStt(
  profile: UserProfile,
  audioBlob: Blob,
): Promise<{ transcript: string; language_code: string; stt_latency_ms: number }> {
  const jwt = await ensureBackendToken(profile);
  const form = new FormData();
  form.append('file', audioBlob, 'recording.webm');
  form.append('language_code', 'unknown');
  const resp = await fetch('/api/voice/stt', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}` },
    body: form,
  });
  if (!resp.ok) {
    let detail = `STT HTTP ${resp.status}`;
    try {
      const e = await resp.json();
      detail = e.detail || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return resp.json();
}

export async function apiVoiceTts(
  profile: UserProfile,
  text: string,
  languageCode = 'auto',
): Promise<{ audio_base64: string; content_type: string; tts_latency_ms: number }> {
  const jwt = await ensureBackendToken(profile);
  return apiFetch(
    '/api/voice/tts',
    {
      method: 'POST',
      body: JSON.stringify({ text, language_code: languageCode }),
    },
    jwt,
  );
}
