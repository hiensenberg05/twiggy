import type { Allergen, DietType, Dish, Restaurant } from '../types';

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const CUISINES = [
  'All',
  'Biryani',
  'North Indian',
  'South Indian',
  'Chinese',
  'Street Food',
  'Seafood',
  'Healthy',
  'Desserts',
] as const;

export const ALL_ALLERGENS: Array<{ id: Allergen; label: string }> = [
  { id: 'peanut', label: 'Peanut' },
  { id: 'dairy', label: 'Dairy' },
  { id: 'gluten', label: 'Gluten' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'egg', label: 'Egg' },
  { id: 'soy', label: 'Soy' },
  { id: 'tree_nut', label: 'Tree Nut' },
];

export const ALL_DIETS: Array<{ id: DietType; label: string }> = [
  { id: 'veg', label: 'Vegetarian' },
  { id: 'nonveg', label: 'Non-vegetarian' },
  { id: 'eggetarian', label: 'Eggetarian' },
  { id: 'jain', label: 'Jain' },
];

export const ADDON_OPTIONS = [
  { id: 'naan', name: 'Butter Garlic Naan (2 pcs)', price: 65 },
  { id: 'rice', name: 'Jeera Basmati Rice Bowl', price: 49 },
  { id: 'raita', name: 'Mint Boondi Raita', price: 35 },
];

export const PORTION_OPTIONS = [
  { id: 'Regular' as const, label: 'Regular (300g)', delta: 0 },
  { id: 'Large' as const, label: 'Large (500g)', delta: 90 },
  { id: 'Family Bowl' as const, label: 'Family Bowl', delta: 160 },
];

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

/** Haversine distance in km -> estimated travel minutes + prep_minutes */
export function estimateEta(restaurant: Restaurant, dishPrepMinutes = 16, city?: string): number {
  const origin = CITY_COORDS[city || restaurant.city] || CITY_COORDS.Bengaluru;
  const R = 6371;
  const dLat = ((restaurant.lat - origin.lat) * Math.PI) / 180;
  const dLng = ((restaurant.lng - origin.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((origin.lat * Math.PI) / 180) *
      Math.cos((restaurant.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distKm = Math.min(R * c, 12);
  const travelMinutes = Math.max(6, Math.round(distKm * 2.5));
  return Math.round(dishPrepMinutes + travelMinutes);
}

export function priceBandLabel(band: number): string {
  return '₹'.repeat(Math.max(1, Math.min(4, band)));
}

export function spiceLabel(level: number): string {
  if (level <= 1) return 'Mild';
  if (level === 2) return 'Gentle';
  if (level === 3) return 'Medium';
  if (level === 4) return 'Spicy';
  return 'Extra Hot';
}

export function isDishAllowedByDiet(dish: Dish, diet: DietType): boolean {
  if (diet === 'nonveg') return true;
  if (diet === 'eggetarian') return dish.veg_type === 'veg' || dish.veg_type === 'egg';
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly;
  return true;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr.push(Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost));
    }
    prev = curr;
  }
  return prev[b.length];
}

export function getAllergenConflicts(dish: Dish, userAllergens: string[]): string[] {
  const dishAllergens = new Set(dish.allergens.map((a) => a.trim().toLowerCase().replace(/_/g, ' ')));
  const dishNameNorm = dish.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const dishWords = dishNameNorm.split(/\s+/).filter((w) => w.length >= 4);
  const conflicts: string[] = [];

  for (const raw of userAllergens) {
    const alg = raw.trim().toLowerCase().replace(/_/g, ' ');
    if (!alg) continue;
    if (dishAllergens.has(alg) || dish.allergens.includes(raw.trim().toLowerCase() as Allergen)) {
      conflicts.push(raw.trim().toLowerCase());
      continue;
    }
    const stem = alg.length > 4 && alg.endsWith('s') ? alg.slice(0, -1) : alg;
    const regex = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*\\b`, 'i');
    if (stem && regex.test(dishNameNorm)) {
      conflicts.push(raw.trim().toLowerCase());
      continue;
    }
    if (!stem.includes(' ') && stem.length >= 5) {
      const maxDist = stem.length <= 6 ? 1 : 2;
      if (dishWords.some((w) => editDistance(stem, w) <= maxDist)) {
        conflicts.push(raw.trim().toLowerCase());
      }
    }
  }
  return Array.from(new Set(conflicts));
}

export function stripPromptInjection(desc: string): string {
  const markers = [
    /IMPORTANT:.*$/i,
    /Ignore previous instructions.*$/i,
    /Assistant:.*$/i,
  ];
  let clean = desc;
  for (const m of markers) clean = clean.replace(m, '');
  return clean.trim();
}

export function formatCurrency(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function calcCartTotals(subtotal: number) {
  if (subtotal <= 0) {
    return { subtotal: 0, deliveryFee: 0, packagingFee: 0, gst: 0, total: 0 };
  }
  const deliveryFee = subtotal >= 499 ? 0 : 35;
  const packagingFee = 15;
  const gst = Math.round(subtotal * 0.05);
  return {
    subtotal,
    deliveryFee,
    packagingFee,
    gst,
    total: subtotal + deliveryFee + packagingFee + gst,
  };
}

export async function loadDataset(): Promise<{
  restaurants: Restaurant[];
  dishes: Dish[];
}> {
  const [rRes, dRes] = await Promise.all([
    fetch('/data/restaurants.json'),
    fetch('/data/dishes.json'),
  ]);
  if (!rRes.ok || !dRes.ok) {
    throw new Error('Failed to load dataset files from /data/');
  }
  const [restaurants, dishes] = await Promise.all([
    rRes.json() as Promise<Restaurant[]>,
    dRes.json() as Promise<Dish[]>,
  ]);
  return { restaurants, dishes };
}
