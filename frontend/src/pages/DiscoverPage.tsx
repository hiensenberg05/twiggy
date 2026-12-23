import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  ShieldCheck,
  Sparkles,
  Star,
  Zap,
} from 'lucide-react';
import type { AppPage, Dish, Restaurant, UserProfile } from '../types';
import {
  CUISINES,
  estimateEta,
  formatCurrency,
  getAllergenConflicts,
  isDishAllowedByDiet,
  priceBandLabel,
  stripPromptInjection,
} from '../lib/data';
import { HERO_IMAGE, getCuisineImage, getDishImage } from '../lib/images';
import { DietBadge } from '../components/DishBadges';

interface DiscoverPageProps {
  restaurants: Restaurant[];
  dishes: Dish[];
  profile: UserProfile;
  savedIds: string[];
  onToggleSave: (restaurantId: string) => void;
  onNavigate: (page: AppPage) => void;
  onSelectCuisine: (cuisine: string) => void;
  onSelectDish: (dish: Dish, restaurant: Restaurant) => void;
  onTryGeniePrompt: (prompt: string) => void;
}

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  restaurants,
  dishes,
  profile,
  savedIds,
  onToggleSave,
  onNavigate,
  onSelectCuisine,
  onSelectDish,
  onTryGeniePrompt,
}) => {
  const [activeCuisine, setActiveCuisine] = useState<string>('All');
  const restaurantMap = useMemo(
    () => new Map(restaurants.map((r) => [r.id, r])),
    [restaurants],
  );

  const popularRestaurants = useMemo(() => {
    return restaurants
      .filter((r) => r.city.toLowerCase() === profile.city.toLowerCase())
      .filter((r) => activeCuisine === 'All' || r.cuisine === activeCuisine)
      .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating)
      .slice(0, 4);
  }, [restaurants, profile.city, activeCuisine]);

  const trendingDishes = useMemo(() => {
    const cityOpen = dishes.filter((d) => {
      const r = restaurantMap.get(d.restaurant_id);
      if (!r || !r.is_open) return false;
      if (r.city.toLowerCase() !== profile.city.toLowerCase()) return false;
      if (activeCuisine !== 'All' && r.cuisine !== activeCuisine) return false;
      if (!isDishAllowedByDiet(d, profile.diet)) return false;
      if (getAllergenConflicts(d, profile.allergens).length > 0) return false;
      return true;
    });
    const seen = new Set<string>();
    const out: Array<{ dish: Dish; restaurant: Restaurant }> = [];
    for (const dish of cityOpen.sort((a, b) => b.rating - a.rating)) {
      const base = dish.name.replace(/\s*\([^)]+\)\s*$/, '');
      if (seen.has(base)) continue;
      seen.add(base);
      out.push({ dish, restaurant: restaurantMap.get(dish.restaurant_id)! });
      if (out.length === 3) break;
    }
    return out;
  }, [dishes, restaurantMap, profile.city, profile.diet, profile.allergens, activeCuisine]);

  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-8 sm:py-10 space-y-14">
      {/* Hero */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#18181c] border border-[#2a2a32] text-xs font-medium text-zinc-200">
            <span className="w-2 h-2 rounded-full bg-[#f0264c]" />
            AI-First Culinary Marketplace · {profile.city}
          </div>

          <h1 className="font-display text-5xl sm:text-6xl font-extrabold tracking-tight leading-[1.03] text-white">
            GOOD FOOD.
            <br />
            <span className="text-[#f0264c]">SMARTER</span>
            <br />
            ORDERING.
          </h1>

          <p className="text-sm sm:text-base text-zinc-400 max-w-lg leading-relaxed">
            Discover great food from 120 kitchens across 6 cities. Tell Genie your
            craving, spice level, allergens, and budget—get safe picks and one-tap
            cart building in seconds.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => onNavigate('menu')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-sm font-semibold text-white shadow-lg shadow-[#f0264c]/25 transition-colors"
            >
              Order now
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => onNavigate('chat')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#18181c] hover:bg-[#222228] border border-[#2d2d35] text-sm font-semibold text-white transition-colors"
            >
              <Sparkles className="w-4 h-4 text-[#f0264c]" />
              Meet Genie
            </button>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-3 border-t border-[#1e1e24]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#f0264c] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Safe guardrails.</p>
                <p className="text-[11px] text-zinc-500">Diet & allergen checks</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-[#f0264c] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">Smart picks.</p>
                <p className="text-[11px] text-zinc-500">Matched to your budget</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Zap className="w-4 h-4 text-[#f0264c] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-white">MCP-ready.</p>
                <p className="text-[11px] text-zinc-500">Order from Claude too</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Hero Image Card */}
        <div className="lg:col-span-6">
          <div className="relative rounded-3xl overflow-hidden border border-[#26262c] bg-[#141417] shadow-2xl">
            <img
              src={HERO_IMAGE}
              alt="Twiggy Genie Indian Feast"
              className="w-full h-[380px] sm:h-[460px] xl:h-[520px] object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5 bg-gradient-to-t from-black/95 via-black/70 to-transparent">
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#141417]/90 backdrop-blur border border-[#2c2c34] p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-[#f0264c]/15 flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4 text-[#f0264c]" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      Ask Genie: &ldquo;Spicy {profile.diet} dinner under ₹{profile.budget}&rdquo;
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      Filters {restaurants.length} kitchens &amp; {dishes.length.toLocaleString()} dishes safely
                    </p>
                  </div>
                </div>
                <button
                  onClick={() =>
                    onTryGeniePrompt(
                      `order something spicy under ${profile.budget} that arrives fast`,
                    )
                  }
                  className="px-4 py-1.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-xs font-semibold text-white shrink-0 transition-colors"
                >
                  Try now
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Explore by Cuisine */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
            Explore by Cuisine
          </h2>
          <button
            onClick={() => {
              onSelectCuisine('All');
              onNavigate('menu');
            }}
            className="text-xs font-semibold text-[#f0264c] hover:underline"
          >
            View full menu
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {CUISINES.map((c) => {
            const active = activeCuisine === c;
            return (
              <button
                key={c}
                onClick={() => setActiveCuisine(c)}
                className={`px-4 py-2 rounded-full text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#f0264c] border-[#f0264c] text-white'
                    : 'bg-[#16161a] border-[#26262c] text-zinc-300 hover:border-zinc-500'
                }`}
              >
                {c}
              </button>
            );
          })}
        </div>
      </section>

      {/* Popular Restaurants */}
      <section className="space-y-5">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              Popular Restaurants
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Handpicked kitchens delivering hot across {profile.city}.
            </p>
          </div>
          <button
            onClick={() => {
              onSelectCuisine(activeCuisine);
              onNavigate('menu');
            }}
            className="text-xs font-semibold text-[#f0264c] hover:underline"
          >
            See all {restaurants.length}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {popularRestaurants.map((r) => {
            const eta = estimateEta(r, 14, profile.city);
            const saved = savedIds.includes(r.id);
            return (
              <div
                key={r.id}
                onClick={() => {
                  onSelectCuisine(r.cuisine);
                  onNavigate('menu');
                }}
                className="group cursor-pointer rounded-2xl bg-[#151519] border border-[#24242b] hover:border-[#3c3c47] overflow-hidden transition-all"
              >
                <div className="relative h-40 overflow-hidden bg-[#1b1b20]">
                  <img
                    src={getCuisineImage(r.cuisine)}
                    alt={r.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(r.id);
                    }}
                    className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/65 backdrop-blur flex items-center justify-center text-white hover:bg-black"
                    title={saved ? 'Remove bookmark' : 'Save restaurant'}
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${saved ? 'fill-[#f0264c] text-[#f0264c]' : ''}`}
                    />
                  </button>
                </div>
                <div className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-white truncate">
                      {r.name}
                    </h3>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[11px] font-semibold shrink-0">
                      {r.rating.toFixed(1)}
                      <Star className="w-2.5 h-2.5 fill-emerald-400" />
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 line-clamp-1">
                    {stripPromptInjection(r.description)}
                  </p>
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <span className="text-zinc-400">
                      {eta - 3}–{eta + 4} min · {priceBandLabel(r.price_band)}
                    </span>
                    <span
                      className={`font-semibold ${
                        r.is_open ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {r.is_open ? 'Open now' : 'Closed'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Trending & Genie Recommended */}
      <section className="space-y-5">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              Trending &amp; Genie Recommended
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Pre-filtered for your <strong className="text-zinc-200">{profile.diet}</strong> profile
              {profile.allergens.length > 0
                ? ` · avoiding ${profile.allergens.join(', ')}`
                : ''}
              .
            </p>
          </div>
          <button
            onClick={() => onNavigate('chat')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#f0264c] hover:underline"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Ask Genie for more
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {trendingDishes.map(({ dish, restaurant }) => (
            <div
              key={dish.id}
              onClick={() => onSelectDish(dish, restaurant)}
              className="group cursor-pointer rounded-2xl bg-[#151519] border border-[#24242b] hover:border-[#3c3c47] overflow-hidden transition-all"
            >
              <div className="h-44 overflow-hidden bg-[#1b1b20]">
                <img
                  src={getDishImage(dish.name, restaurant.cuisine)}
                  alt={dish.name}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <DietBadge vegType={dish.veg_type} jain={dish.jain_friendly} />
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-200">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    {dish.rating.toFixed(1)}
                  </span>
                </div>
                <div>
                  <h3 className="font-display text-base font-bold text-white truncate">
                    {dish.name}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5 truncate">
                    {restaurant.name} · {restaurant.cuisine}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="font-display text-lg font-bold text-white">
                    {formatCurrency(dish.price)}
                  </span>
                  <span className="px-4 py-1.5 rounded-full bg-[#f0264c] group-hover:bg-[#d91d41] text-xs font-semibold text-white transition-colors">
                    Customize
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Promo Banners */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-3xl bg-[#16161a] border border-[#26262c] p-7 space-y-4">
          <span className="inline-block px-3 py-1 rounded-full bg-[#f0264c]/15 text-[#f0264c] text-[10px] font-bold uppercase tracking-wider">
            GENIE50
          </span>
          <div>
            <h3 className="font-display text-2xl font-bold text-white">
              Flat ₹150 off your first Genie AI order
            </h3>
            <p className="text-xs text-zinc-400 mt-1.5">
              Valid on orders above ₹399 across all open partner kitchens.
            </p>
          </div>
          <button
            onClick={() => onNavigate('chat')}
            className="px-5 py-2.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-xs font-semibold text-white transition-colors"
          >
            Order with Genie
          </button>
        </div>

        <div className="rounded-3xl bg-[#f8e9e9] p-7 space-y-4">
          <span className="inline-block px-3 py-1 rounded-full bg-[#f0264c] text-white text-[10px] font-bold uppercase tracking-wider">
            ZERO DELIVERY
          </span>
          <div>
            <h3 className="font-display text-2xl font-bold text-[#141417]">
              Free express delivery on orders ₹499+
            </h3>
            <p className="text-xs text-[#543f42] mt-1.5">
              Available across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai &amp; Pune.
            </p>
          </div>
          <button
            onClick={() => onNavigate('menu')}
            className="px-5 py-2.5 rounded-full bg-[#141417] hover:bg-[#24242b] text-xs font-semibold text-white transition-colors"
          >
            Browse full menu
          </button>
        </div>
      </section>
    </div>
  );
};
