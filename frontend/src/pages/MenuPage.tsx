import React, { useMemo, useState } from 'react';
import { Clock, Heart, Plus, ShieldAlert, Star } from 'lucide-react';
import type { Allergen, DietType, Dish, Restaurant, UserProfile } from '../types';
import {
  ALL_ALLERGENS,
  ALL_DIETS,
  CUISINES,
  estimateEta,
  formatCurrency,
  getAllergenConflicts,
  isDishAllowedByDiet,
} from '../lib/data';
import { getDishImage } from '../lib/images';
import { DietBadge, SpiceBadge } from '../components/DishBadges';

interface MenuPageProps {
  restaurants: Restaurant[];
  dishes: Dish[];
  profile: UserProfile;
  search: string;
  selectedCuisine: string;
  onSelectCuisine: (c: string) => void;
  savedIds: string[];
  onToggleSave: (restaurantId: string) => void;
  onSelectDish: (dish: Dish, restaurant: Restaurant) => void;
  onQuickAdd: (dish: Dish, restaurant: Restaurant) => void;
}

export const MenuPage: React.FC<MenuPageProps> = ({
  restaurants,
  dishes,
  profile,
  search,
  selectedCuisine,
  onSelectCuisine,
  savedIds,
  onToggleSave,
  onSelectDish,
  onQuickAdd,
}) => {
  const [dietFilter, setDietFilter] = useState<'all' | DietType>('all');
  const [allergenFilter, setAllergenFilter] = useState<'none' | Allergen>('none');
  const [sortBy, setSortBy] = useState<'rating' | 'price_asc' | 'eta'>('rating');
  const [showOpenOnly, setShowOpenOnly] = useState(true);
  const [pageSize, setPageSize] = useState(24);

  const restaurantMap = useMemo(
    () => new Map(restaurants.map((r) => [r.id, r])),
    [restaurants],
  );

  const filteredDishes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = dishes
      .map((dish) => {
        const restaurant = restaurantMap.get(dish.restaurant_id);
        return restaurant ? { dish, restaurant } : null;
      })
      .filter((x): x is { dish: Dish; restaurant: Restaurant } => Boolean(x))
      .filter(({ dish, restaurant }) => {
        if (restaurant.city.toLowerCase() !== profile.city.toLowerCase()) return false;
        if (showOpenOnly && !restaurant.is_open) return false;
        if (selectedCuisine !== 'All' && restaurant.cuisine !== selectedCuisine) return false;
        if (dietFilter !== 'all' && !isDishAllowedByDiet(dish, dietFilter)) return false;
        if (allergenFilter !== 'none' && dish.allergens.includes(allergenFilter)) return false;
        if (q) {
          const hay = `${dish.name} ${restaurant.name} ${restaurant.cuisine}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    if (sortBy === 'price_asc') {
      list.sort((a, b) => a.dish.price - b.dish.price);
    } else if (sortBy === 'eta') {
      list.sort(
        (a, b) =>
          estimateEta(a.restaurant, a.dish.prep_minutes, profile.city) -
          estimateEta(b.restaurant, b.dish.prep_minutes, profile.city),
      );
    } else {
      list.sort((a, b) => b.dish.rating - a.dish.rating);
    }
    return list;
  }, [
    dishes,
    restaurantMap,
    profile.city,
    search,
    selectedCuisine,
    dietFilter,
    allergenFilter,
    sortBy,
    showOpenOnly,
  ]);

  const visible = filteredDishes.slice(0, pageSize);

  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-8 space-y-6">
      {/* Heading */}
      <div>
        <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
          FIND YOUR NEXT <span className="text-[#f0264c]">FAVORITE.</span>
        </h1>
        <p className="text-sm text-zinc-400 mt-1.5">
          Browse {filteredDishes.length} dishes in {profile.city} with instant dietary, allergen,
          and spice filtering.
        </p>
      </div>

      {/* Cuisine Pills */}
      <div className="flex flex-wrap gap-2">
        {CUISINES.map((c) => {
          const active = selectedCuisine === c;
          return (
            <button
              key={c}
              onClick={() => {
                onSelectCuisine(c);
                setPageSize(24);
              }}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-[#141417] border border-[#24242b]">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={dietFilter}
            onChange={(e) => setDietFilter(e.target.value as 'all' | DietType)}
            className="px-3.5 py-2 rounded-full bg-[#1c1c22] border border-[#2c2c34] text-xs font-medium text-white outline-none focus:border-[#f0264c]"
          >
            <option value="all">All Diets</option>
            {ALL_DIETS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>

          <select
            value={allergenFilter}
            onChange={(e) => setAllergenFilter(e.target.value as 'none' | Allergen)}
            className="px-3.5 py-2 rounded-full bg-[#1c1c22] border border-[#2c2c34] text-xs font-medium text-white outline-none focus:border-[#f0264c]"
          >
            <option value="none">No Allergen Filter</option>
            {ALL_ALLERGENS.map((a) => (
              <option key={a.id} value={a.id}>
                Exclude {a.label}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#1c1c22] border border-[#2c2c34] text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showOpenOnly}
              onChange={(e) => setShowOpenOnly(e.target.checked)}
              className="accent-[#f0264c]"
            />
            Open now only
          </label>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500">Sort by:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'rating' | 'price_asc' | 'eta')}
            className="px-3.5 py-2 rounded-full bg-[#1c1c22] border border-[#2c2c34] text-xs font-medium text-white outline-none focus:border-[#f0264c]"
          >
            <option value="rating">Rating: High to Low</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="eta">Fastest ETA</option>
          </select>
        </div>
      </div>

      {/* Grid */}
      {visible.length === 0 ? (
        <div className="rounded-3xl bg-[#141417] border border-[#24242b] p-12 text-center">
          <p className="font-display text-lg font-bold text-white">No dishes match your filters</p>
          <p className="text-xs text-zinc-400 mt-1">
            Try clearing the search query or relaxing a dietary/allergen filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {visible.map(({ dish, restaurant }) => {
            const eta = estimateEta(restaurant, dish.prep_minutes, profile.city);
            const allergenConflicts = getAllergenConflicts(dish, profile.allergens);
            const dietConflict = !isDishAllowedByDiet(dish, profile.diet);
            const blocked = !restaurant.is_open || dietConflict || allergenConflicts.length > 0;
            const saved = savedIds.includes(restaurant.id);

            return (
              <div
                key={dish.id}
                onClick={() => onSelectDish(dish, restaurant)}
                className="group cursor-pointer rounded-2xl bg-[#151519] border border-[#24242b] hover:border-[#3c3c47] overflow-hidden flex flex-col transition-all"
              >
                <div className="relative h-48 overflow-hidden bg-[#1b1b20]">
                  <img
                    src={getDishImage(dish.name, restaurant.cuisine)}
                    alt={dish.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(restaurant.id);
                    }}
                    className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/65 backdrop-blur flex items-center justify-center text-white hover:bg-black"
                  >
                    <Heart
                      className={`w-3.5 h-3.5 ${saved ? 'fill-[#f0264c] text-[#f0264c]' : ''}`}
                    />
                  </button>
                  {!restaurant.is_open && (
                    <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full bg-black/80 text-amber-300 text-[10px] font-semibold">
                      Closed
                    </span>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <DietBadge vegType={dish.veg_type} jain={dish.jain_friendly} />
                        <SpiceBadge level={dish.spice_level} />
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-white">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                        {dish.rating.toFixed(1)}
                      </span>
                    </div>

                    <div>
                      <h3 className="font-display text-base font-bold text-white leading-snug">
                        {dish.name}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5 truncate">
                        {restaurant.name} · {restaurant.cuisine}
                      </p>
                    </div>

                    {blocked && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[10px] font-medium text-rose-300">
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                        {!restaurant.is_open
                          ? 'Restaurant closed'
                          : allergenConflicts.length > 0
                            ? `Contains ${allergenConflicts.join(', ')}`
                            : `Not ${profile.diet}-friendly`}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#222228]">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-display text-base font-bold text-white">
                        {formatCurrency(dish.price)}
                      </span>
                      <span className="text-zinc-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {eta} min
                      </span>
                    </div>

                    <button
                      disabled={blocked}
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickAdd(dish, restaurant);
                      }}
                      className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-35 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filteredDishes.length > visible.length && (
        <div className="flex justify-center pt-4">
          <button
            onClick={() => setPageSize((s) => s + 24)}
            className="px-6 py-2.5 rounded-full bg-[#18181c] hover:bg-[#222228] border border-[#2c2c34] text-xs font-semibold text-white transition-colors"
          >
            Load more dishes ({filteredDishes.length - visible.length} remaining)
          </button>
        </div>
      )}
    </div>
  );
};
