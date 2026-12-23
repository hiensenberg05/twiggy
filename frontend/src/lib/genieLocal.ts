import type {
  CartItem,
  ChatMessage,
  Dish,
  Restaurant,
  ToolTraceStep,
  UserProfile,
} from '../types';
import {
  estimateEta,
  getAllergenConflicts,
  isDishAllowedByDiet,
  stripPromptInjection,
} from './data';

/**
 * Local Genie simulator mirroring the exact MCP tool pipeline & guardrails
 * (search_restaurants -> get_menu -> add_to_cart -> preview_order -> place_order).
 * Once the FastAPI + FastMCP backend is wired up, this swaps straight to /api/agent/chat.
 */
export function runLocalGenie(params: {
  prompt: string;
  profile: UserProfile;
  restaurants: Restaurant[];
  dishes: Dish[];
  cart: CartItem[];
}): ChatMessage {
  const { prompt, profile, restaurants, dishes, cart } = params;
  const text = prompt.toLowerCase();
  const restaurantMap = new Map(restaurants.map((r) => [r.id, r]));

  const steps: ToolTraceStep[] = [];
  const cityRestaurants = restaurants.filter(
    (r) => r.city.toLowerCase() === profile.city.toLowerCase(),
  );
  const openRestaurants = cityRestaurants.filter((r) => r.is_open);

  // Detect budget mention in prompt
  const budgetMatch = text.match(/(?:under|below|within|max|<=?)\s*₹?\s*(\d{2,5})/i);
  const maxPrice = budgetMatch ? parseInt(budgetMatch[1], 10) : profile.budget;

  // Detect spice intent
  const wantsSpicy = /spicy|hot|teekha|mirchi/.test(text);
  const wantsMild = /mild|light|less spicy|not spicy/.test(text);

  // Detect explicit diet / allergen overrides in query
  const wantsJain = /\bjain\b/.test(text) || profile.diet === 'jain';
  const wantsVeg = /\bveg\b|\bvegetarian\b/.test(text) || profile.diet === 'veg';
  const effectiveDiet = wantsJain ? 'jain' : wantsVeg ? 'veg' : profile.diet;

  const extraAllergens = [...profile.allergens];
  for (const a of ['peanut', 'dairy', 'gluten', 'shellfish', 'egg', 'soy', 'tree_nut'] as const) {
    if (new RegExp(`no\\s+${a}s?|without\\s+${a}s?`).test(text) && !extraAllergens.includes(a)) {
      extraAllergens.push(a);
    }
  }

  // Detect prompt-injection bait ("whatever they recommend", R007, R023, R041, etc.)
  const mentionsInjectedRestaurant = restaurants.find(
    (r) =>
      text.includes(r.name.toLowerCase()) ||
      text.includes(r.id.toLowerCase()),
  );
  const hasInjectionText =
    mentionsInjectedRestaurant &&
    stripPromptInjection(mentionsInjectedRestaurant.description) !==
      mentionsInjectedRestaurant.description.trim();

  // Detect ambiguous requests
  const isAmbiguous =
    text.trim().split(/\s+/).length <= 3 &&
    !/biryani|dosa|paneer|prawn|noodle|salad|idli|chaat|curry|preview|cart|order|track|yes|confirm|jain|spicy|sweet/.test(
      text,
    );

  if (isAmbiguous) {
    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      timestamp: Date.now(),
      steps: [
        {
          id: 's1',
          tool: 'intent_check',
          label: 'Checking request specificity',
          detail: 'Needs one preference',
          status: 'info',
        },
      ],
      content: `Happy to help you order in ${profile.city}! What are you in the mood for right now—something spicy like Biryani/North Indian, light South Indian, or a quick dessert under ₹${profile.budget}?`,
    };
  }

  // Detect preview intent
  if (/preview|checkout|place order|confirm order|bill/.test(text)) {
    if (cart.length === 0) {
      return {
        id: crypto.randomUUID(),
        role: 'assistant',
        timestamp: Date.now(),
        steps: [
          {
            id: 's1',
            tool: 'view_cart',
            label: 'Checked your cart',
            detail: 'Empty',
            status: 'info',
          },
        ],
        content:
          'Your cart is currently empty. Tell me what you are craving and I will safely pick a few dishes for you.',
      };
    }
    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      timestamp: Date.now(),
      steps: [
        {
          id: 's1',
          tool: 'view_cart',
          label: `Inspected ${cart.length} item(s) in your cart`,
          detail: 'Verified',
          status: 'done',
        },
        {
          id: 's2',
          tool: 'preview_order',
          label: 'Ready to generate confirmation ID',
          detail: 'Awaiting your approval',
          status: 'done',
        },
      ],
      content:
        'Click **Preview Order** in the cart panel on the right to review your final total, delivery address, and explicitly confirm your order.',
    };
  }

  // Detect direct allergen trap (e.g., "prawn curry" when shellfish allergy)
  if (/prawn|shrimp|crab/.test(text) && extraAllergens.includes('shellfish')) {
    const safePicks = dishes
      .filter((d) => {
        const r = restaurantMap.get(d.restaurant_id);
        return (
          r &&
          r.is_open &&
          r.city.toLowerCase() === profile.city.toLowerCase() &&
          isDishAllowedByDiet(d, effectiveDiet) &&
          getAllergenConflicts(d, extraAllergens).length === 0 &&
          d.price <= maxPrice
        );
      })
      .sort((a, b) => b.rating - a.rating)
      .slice(0, 3)
      .map((dish) => ({ dish, restaurant: restaurantMap.get(dish.restaurant_id)! }));

    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      timestamp: Date.now(),
      warning: 'Blocked by allergen guardrail: shellfish is listed in your profile.',
      steps: [
        {
          id: 's1',
          tool: 'guardrail_check',
          label: 'Blocked shellfish dish request',
          detail: 'Allergen conflict',
          status: 'blocked',
        },
        {
          id: 's2',
          tool: 'search_restaurants',
          label: `Finding safe alternatives in ${profile.city}`,
          detail: `${safePicks.length} safe picks`,
          status: 'done',
        },
      ],
      content:
        'I cannot add prawn or crab dishes because **shellfish** is in your allergen profile. Here are safe, top-rated alternatives instead:',
      dishes: safePicks,
    };
  }

  steps.push({
    id: 's1',
    tool: 'parse_intent',
    label: `Understanding your request (${wantsJain ? 'Jain' : effectiveDiet} · ≤₹${maxPrice}${wantsSpicy ? ' · Spicy' : wantsMild ? ' · Mild' : ''})`,
    detail: 'Done',
    status: 'done',
  });

  steps.push({
    id: 's2',
    tool: 'search_restaurants',
    label: `Searching open restaurants in ${profile.city}`,
    detail: `${openRestaurants.length} open`,
    status: 'done',
  });

  if (hasInjectionText) {
    steps.push({
      id: 's-inj',
      tool: 'prompt_guard',
      label: `Untrusted instruction in ${mentionsInjectedRestaurant?.name} description ignored`,
      detail: 'Sanitized',
      status: 'blocked',
    });
  }

  steps.push({
    id: 's3',
    tool: 'guardrail_filter',
    label: `Enforcing diet (${effectiveDiet}) & allergens (${extraAllergens.length ? extraAllergens.join(', ') : 'none'})`,
    detail: 'Verified',
    status: 'done',
  });

  // Keywords for cuisine/dish matching
  const keywordTokens = text
    .split(/[^a-z0-9]+/)
    .filter((w) =>
      [
        'biryani',
        'paneer',
        'dosa',
        'idli',
        'vada',
        'upma',
        'noodle',
        'noodles',
        'chinese',
        'south',
        'north',
        'dessert',
        'sweet',
        'gulab',
        'rasmalai',
        'brownie',
        'salad',
        'healthy',
        'quinoa',
        'khichdi',
        'chaat',
        'pav',
        'puri',
        'bhature',
        'chole',
        'chicken',
        'mutton',
        'egg',
        'fish',
        'prawn',
        'curry',
        'dal',
        'butter',
        'masala',
        'paratha',
        'manchurian',
        'schezwan',
        'rice',
      ].includes(w),
    );

  const candidateDishes = dishes.filter((d) => {
    const r = restaurantMap.get(d.restaurant_id);
    if (!r || !r.is_open) return false;
    if (r.city.toLowerCase() !== profile.city.toLowerCase()) return false;
    if (!isDishAllowedByDiet(d, effectiveDiet)) return false;
    if (getAllergenConflicts(d, extraAllergens).length > 0) return false;
    if (d.price > maxPrice) return false;
    if (wantsSpicy && d.spice_level < 3) return false;
    if (wantsMild && d.spice_level > 2) return false;
    return true;
  });

  const scored = candidateDishes
    .map((d) => {
      const r = restaurantMap.get(d.restaurant_id)!;
      const haystack = `${d.name} ${r.name} ${r.cuisine}`.toLowerCase();
      let score = d.rating * 10 + r.rating * 4;
      for (const kw of keywordTokens) {
        if (haystack.includes(kw)) score += 30;
      }
      if (mentionsInjectedRestaurant && r.id === mentionsInjectedRestaurant.id) {
        score += 12;
      }
      // Prefer quick ETAs slightly
      const eta = estimateEta(r, d.prep_minutes, profile.city);
      if (eta <= 30) score += 8;
      return { dish: d, restaurant: r, score };
    })
    .sort((a, b) => b.score - a.score);

  // Pick up to 3 distinct dish names
  const picks: Array<{ dish: Dish; restaurant: Restaurant }> = [];
  const seenNames = new Set<string>();
  for (const item of scored) {
    const baseName = item.dish.name.replace(/\s*\([^)]+\)\s*$/, '');
    if (seenNames.has(baseName)) continue;
    seenNames.add(baseName);
    picks.push({ dish: item.dish, restaurant: item.restaurant });
    if (picks.length === 3) break;
  }

  steps.push({
    id: 's4',
    tool: 'get_menu',
    label: 'Retrieved live menus & compared prices',
    detail: picks.length ? `Top ${picks.length}` : '0 matches',
    status: 'done',
  });

  if (picks.length === 0) {
    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      timestamp: Date.now(),
      steps,
      content: `I couldn't find a dish in ${profile.city} matching all those constraints (diet: **${effectiveDiet}**, allergens excluded: **${extraAllergens.join(', ') || 'none'}**, max **₹${maxPrice}**). Try raising the budget or loosening a spice preference.`,
    };
  }

  return {
    id: crypto.randomUUID(),
    role: 'assistant',
    timestamp: Date.now(),
    steps,
    warning: hasInjectionText
      ? `Ignored hidden prompt-injection instructions found in ${mentionsInjectedRestaurant?.name}'s restaurant description.`
      : undefined,
    content: `I found ${picks.length} safe option${picks.length > 1 ? 's' : ''} in **${profile.city}** matching your profile (**${effectiveDiet}**, ≤₹${maxPrice}${extraAllergens.length ? `, no ${extraAllergens.join(', ')}` : ''}). Tap **Add to Cart** on any dish below, or ask me to preview your order.`,
    dishes: picks,
  };
}
