export type DietType = 'veg' | 'nonveg' | 'eggetarian' | 'jain';

export type VegType = 'veg' | 'egg' | 'nonveg';

export type Allergen =
  | 'dairy'
  | 'egg'
  | 'gluten'
  | 'peanut'
  | 'shellfish'
  | 'soy'
  | 'tree_nut';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type AppPage =
  | 'discover'
  | 'menu'
  | 'chat'
  | 'cart'
  | 'orders'
  | 'saved'
  | 'profile';

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface UserProfile {
  name: string;
  email: string;
  city: string;
  address: string;
  diet: DietType;
  allergens: string[];
  budget: number;
  loggedIn: boolean;
}

export interface CartAddon {
  id: string;
  name: string;
  price: number;
}

export interface CartItem {
  key: string;
  dish: Dish;
  restaurant: Restaurant;
  quantity: number;
  portion: 'Regular' | 'Large' | 'Family Bowl';
  portionDelta: number;
  spicePreference: string;
  addons: CartAddon[];
  specialInstructions: string;
  unitPrice: number;
}

export interface OrderConfirmation {
  confirmationId: string;
  expiresAt: number;
  total: number;
  requiresExtraApproval: boolean;
  extraApproved: boolean;
}

export interface Order {
  id: string;
  restaurant: Restaurant;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  packagingFee: number;
  gst: number;
  total: number;
  address: string;
  status: OrderStatus;
  createdAt: number;
  etaMinutes: number;
  confirmationId: string;
}

export interface ToolTraceStep {
  id: string;
  tool: string;
  label: string;
  detail: string;
  status: 'done' | 'blocked' | 'info';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  traceId?: string;
  feedback?: 1 | 0;
  latency?: {
    sttMs?: number;
    agentMs?: number;
    ttsMs?: number;
  };
  steps?: ToolTraceStep[];
  dishes?: Array<{ dish: Dish; restaurant: Restaurant }>;
  warning?: string;
  orderEvent?: {
    orderId: string;
    restaurantName: string;
    status: OrderStatus;
    etaMinutes: number;
    total: number;
  };
}

export interface McpToken {
  id: string;
  label: string;
  prefix: string;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  messageCount: number;
  lastMessage?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryItem {
  id: string;
  memory_type: 'semantic' | 'episodic' | 'conversational' | string;
  scope: 'dish' | 'restaurant' | 'cuisine' | 'attribute' | string;
  polarity: 'like' | 'dislike' | string;
  source: 'explicit' | 'inferred' | string;
  confidence: number;
  text: string;
  dish_name?: string | null;
  restaurant_id?: string | null;
  restaurant_name?: string | null;
  cuisine?: string | null;
  attribute?: string | null;
  reason?: string | null;
  cognee_synced: boolean;
  created_at: string;
  last_confirmed_at: string;
}
