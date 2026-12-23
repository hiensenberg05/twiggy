import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Minus,
  Plus,
  ShoppingCart,
  Star,
  X,
} from 'lucide-react';
import type { CartAddon, Dish, Restaurant, UserProfile } from '../types';
import {
  ADDON_OPTIONS,
  PORTION_OPTIONS,
  estimateEta,
  formatCurrency,
  getAllergenConflicts,
  isDishAllowedByDiet,
  spiceLabel,
} from '../lib/data';
import { getDishImage } from '../lib/images';
import { DietBadge } from './DishBadges';

interface DishDetailModalProps {
  dish: Dish;
  restaurant: Restaurant;
  profile: UserProfile;
  onClose: () => void;
  onAddToCart: (params: {
    dish: Dish;
    restaurant: Restaurant;
    quantity: number;
    portion: 'Regular' | 'Large' | 'Family Bowl';
    portionDelta: number;
    spicePreference: string;
    addons: CartAddon[];
    specialInstructions: string;
  }) => void;
  onBuyNow: (params: {
    dish: Dish;
    restaurant: Restaurant;
    quantity: number;
    portion: 'Regular' | 'Large' | 'Family Bowl';
    portionDelta: number;
    spicePreference: string;
    addons: CartAddon[];
    specialInstructions: string;
  }) => void;
}

export const DishDetailModal: React.FC<DishDetailModalProps> = ({
  dish,
  restaurant,
  profile,
  onClose,
  onAddToCart,
  onBuyNow,
}) => {
  const [portion, setPortion] = useState<'Regular' | 'Large' | 'Family Bowl'>('Regular');
  const [spicePreference, setSpicePreference] = useState(
    dish.spice_level >= 4 ? 'Extra Spicy' : dish.spice_level <= 2 ? 'Mild' : "Medium (Chef's Pick)",
  );
  const [selectedAddons, setSelectedAddons] = useState<string[]>([]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [quantity, setQuantity] = useState(1);

  const portionObj = PORTION_OPTIONS.find((p) => p.id === portion)!;
  const addons = ADDON_OPTIONS.filter((a) => selectedAddons.includes(a.id));
  const addonsSum = addons.reduce((acc, a) => acc + a.price, 0);
  const unitPrice = dish.price + portionObj.delta + addonsSum;
  const total = unitPrice * quantity;
  const eta = estimateEta(restaurant, dish.prep_minutes, profile.city);

  const allergenConflicts = getAllergenConflicts(dish, profile.allergens);
  const dietOk = isDishAllowedByDiet(dish, profile.diet);
  const isBlocked = !restaurant.is_open || !dietOk || allergenConflicts.length > 0;

  const toggleAddon = (id: string) => {
    setSelectedAddons((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const payload = {
    dish,
    restaurant,
    quantity,
    portion,
    portionDelta: portionObj.delta,
    spicePreference,
    addons,
    specialInstructions,
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="relative w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#111114] border border-[#26262c] shadow-2xl">
        {/* Top bar */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-[#111114]/95 backdrop-blur border-b border-[#222228]">
          <button
            onClick={onClose}
            className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#1a1a1f] border border-[#2b2b33] text-xs font-medium text-zinc-200 hover:bg-[#222228]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Menu
          </button>
          <span className="text-xs text-zinc-400 truncate px-2">
            {restaurant.name} · {restaurant.city}
          </span>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#1a1a1f] flex items-center justify-center text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-6">
          {/* Left: Photo + Meta tiles */}
          <div className="space-y-4">
            <div className="aspect-[4/3] w-full rounded-2xl overflow-hidden bg-[#18181c] border border-[#26262c]">
              <img
                src={getDishImage(dish.name, restaurant.cuisine)}
                alt={dish.name}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl bg-[#18181c] border border-[#26262c] p-3 text-center">
                <p className="text-[11px] text-zinc-500">Prep + ETA</p>
                <p className="text-sm font-semibold text-white mt-0.5">{eta} min</p>
              </div>
              <div className="rounded-2xl bg-[#18181c] border border-[#26262c] p-3 text-center">
                <p className="text-[11px] text-zinc-500">Spice Level</p>
                <p className="text-sm font-semibold text-rose-400 mt-0.5">
                  {spiceLabel(dish.spice_level)}
                </p>
              </div>
              <div className="rounded-2xl bg-[#18181c] border border-[#26262c] p-3 text-center">
                <p className="text-[11px] text-zinc-500">Allergens</p>
                <p className="text-xs font-semibold text-zinc-200 mt-1 capitalize">
                  {dish.allergens.length > 0 ? dish.allergens.join(', ').replace(/_/g, ' ') : 'None'}
                </p>
              </div>
            </div>

            {isBlocked && (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3.5 flex items-start gap-2.5 text-xs text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <div>
                  <p className="font-semibold text-rose-300">Blocked by Guardrail</p>
                  {!restaurant.is_open && (
                    <p className="mt-0.5">This restaurant is currently closed and cannot take orders.</p>
                  )}
                  {!dietOk && (
                    <p className="mt-0.5">
                      This dish does not match your <strong>{profile.diet}</strong> dietary preference.
                    </p>
                  )}
                  {allergenConflicts.length > 0 && (
                    <p className="mt-0.5">
                      Contains allergen(s) from your profile:{' '}
                      <strong className="capitalize">{allergenConflicts.join(', ').replace(/_/g, ' ')}</strong>.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: Customization */}
          <div className="flex flex-col justify-between gap-5">
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <DietBadge vegType={dish.veg_type} jain={dish.jain_friendly} />
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-white">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    {dish.rating.toFixed(1)}
                  </span>
                </div>
                <h2 className="font-display text-2xl font-bold text-white">{dish.name}</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  By {restaurant.name} · {restaurant.cuisine}
                </p>
                <p className="font-display text-2xl font-bold text-[#f0264c] mt-3">
                  {formatCurrency(dish.price)}
                </p>
              </div>

              {/* Portion Size */}
              <div>
                <p className="text-xs font-semibold text-zinc-300 mb-2">
                  Portion Size <span className="text-[#f0264c]">*</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {PORTION_OPTIONS.map((p) => {
                    const active = portion === p.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => setPortion(p.id)}
                        className={`px-2.5 py-2.5 rounded-xl border text-left transition-colors ${
                          active
                            ? 'bg-[#f0264c]/10 border-[#f0264c] text-white'
                            : 'bg-[#18181c] border-[#26262c] text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <p className="text-xs font-semibold truncate">{p.id}</p>
                        <p className="text-[10px] text-zinc-400 mt-0.5">
                          {p.delta === 0 ? 'Base' : `+₹${p.delta}`}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Spice Preference */}
              <div>
                <p className="text-xs font-semibold text-zinc-300 mb-2">Spice Preference</p>
                <div className="flex flex-wrap gap-2">
                  {['Mild', "Medium (Chef's Pick)", 'Extra Spicy'].map((sp) => (
                    <button
                      key={sp}
                      onClick={() => setSpicePreference(sp)}
                      className={`px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${
                        spicePreference === sp
                          ? 'bg-[#f0264c]/10 border-[#f0264c] text-white'
                          : 'bg-[#18181c] border-[#26262c] text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      {sp}
                    </button>
                  ))}
                </div>
              </div>

              {/* Add-ons */}
              <div>
                <p className="text-xs font-semibold text-zinc-300 mb-2">Pair With Add-ons</p>
                <div className="space-y-2">
                  {ADDON_OPTIONS.map((a) => {
                    const checked = selectedAddons.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        onClick={() => toggleAddon(a.id)}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs transition-colors ${
                          checked
                            ? 'bg-[#f0264c]/10 border-[#f0264c] text-white'
                            : 'bg-[#18181c] border-[#26262c] text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span>{a.name}</span>
                        <span className="font-semibold text-zinc-400">+₹{a.price}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Special Instructions */}
              <div>
                <p className="text-xs font-semibold text-zinc-300 mb-2">Special Instructions</p>
                <textarea
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  rows={2}
                  placeholder="E.g. Less oil, no raw onions, pack raita separately..."
                  className="w-full rounded-xl bg-[#18181c] border border-[#26262c] focus:border-[#f0264c]/60 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 outline-none resize-none"
                />
              </div>
            </div>

            {/* Bottom CTA */}
            <div className="flex items-center gap-3 pt-2">
              <div className="flex items-center gap-3 px-3 py-2.5 rounded-full bg-[#18181c] border border-[#26262c]">
                <button
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="text-zinc-400 hover:text-white"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-sm font-semibold w-5 text-center">{quantity}</span>
                <button
                  onClick={() => setQuantity((q) => q + 1)}
                  className="text-zinc-400 hover:text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                disabled={isBlocked}
                onClick={() => onAddToCart(payload)}
                className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
              >
                <ShoppingCart className="w-4 h-4" />
                Add to Cart — {formatCurrency(total)}
              </button>

              <button
                disabled={isBlocked}
                onClick={() => onBuyNow(payload)}
                className="px-5 py-3 rounded-full bg-[#18181c] hover:bg-[#222228] border border-[#2c2c34] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
              >
                Buy Now
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
