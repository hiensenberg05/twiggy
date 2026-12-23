import React from 'react';
import {
  ArrowLeft,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AppPage, CartItem, UserProfile } from '../types';
import { calcCartTotals, estimateEta, formatCurrency } from '../lib/data';
import { getDishImage } from '../lib/images';
import { DietBadge } from '../components/DishBadges';

interface CartPageProps {
  cart: CartItem[];
  profile: UserProfile;
  onUpdateQty: (key: string, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onPreviewOrder: () => void;
  isPreviewing?: boolean;
  onNavigate: (page: AppPage) => void;
}

export const CartPage: React.FC<CartPageProps> = ({
  cart,
  profile,
  onUpdateQty,
  onRemoveItem,
  onPreviewOrder,
  isPreviewing = false,
  onNavigate,
}) => {
  const subtotal = cart.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0);
  const totals = calcCartTotals(subtotal);
  const restaurant = cart[0]?.restaurant;
  const eta = restaurant
    ? estimateEta(restaurant, cart[0]?.dish.prep_minutes || 16, profile.city)
    : 25;

  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate('menu')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#16161b] border border-[#26262e] text-xs font-medium text-zinc-200 hover:bg-[#22222a]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Menu
          </button>
          <h1 className="font-display text-2xl font-bold text-white">Your Cart</h1>
        </div>

        <button
          onClick={() => onNavigate('chat')}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#16161b] border border-[#26262e] text-xs font-medium text-[#f0264c] hover:border-[#f0264c]/40"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Ask Genie
        </button>
      </div>

      {cart.length === 0 ? (
        <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-14 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#1c1c23] flex items-center justify-center mx-auto text-zinc-500">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-white">Your cart is empty</h2>
            <p className="text-xs text-zinc-400 mt-1">
              Explore the menu or ask Genie to build a safe meal within your budget.
            </p>
          </div>
          <div className="flex justify-center gap-3 pt-1">
            <button
              onClick={() => onNavigate('menu')}
              className="px-5 py-2.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-xs font-semibold text-white"
            >
              Browse Menu
            </button>
            <button
              onClick={() => onNavigate('chat')}
              className="px-5 py-2.5 rounded-full bg-[#1a1a21] border border-[#2c2c34] text-xs font-semibold text-white"
            >
              Open Genie Chat
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Items */}
          <div className="lg:col-span-7 rounded-3xl bg-[#141418] border border-[#24242d] p-5 sm:p-6 space-y-5">
            {restaurant && (
              <div className="flex items-center justify-between pb-4 border-b border-[#22222a]">
                <div>
                  <h2 className="font-display text-base font-bold text-white">
                    {restaurant.name}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {restaurant.city} · Est. delivery {Math.max(15, eta - 3)}–{eta + 3} min
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold ${
                    restaurant.is_open
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-rose-500/15 text-rose-400'
                  }`}
                >
                  {restaurant.is_open ? 'Open' : 'Closed'}
                </span>
              </div>
            )}

            <div className="space-y-4">
              {cart.map((item) => (
                <div
                  key={item.key}
                  className="flex items-start gap-4 pb-4 border-b border-[#1e1e26] last:border-b-0 last:pb-0"
                >
                  <img
                    src={getDishImage(item.dish.name, item.restaurant.cuisine)}
                    alt={item.dish.name}
                    className="w-16 h-16 rounded-2xl object-cover shrink-0 border border-[#26262e]"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <DietBadge vegType={item.dish.veg_type} jain={item.dish.jain_friendly} />
                      <h3 className="text-sm font-bold text-white truncate">{item.dish.name}</h3>
                    </div>
                    <p className="text-xs text-zinc-400">
                      {item.portion} · {item.spicePreference}
                      {item.addons.length > 0
                        ? ` · + ${item.addons.map((a) => a.name).join(', ')}`
                        : ''}
                    </p>
                    {item.specialInstructions && (
                      <p className="text-[11px] text-zinc-500 italic">
                        &ldquo;{item.specialInstructions}&rdquo;
                      </p>
                    )}
                    <button
                      onClick={() => onRemoveItem(item.key)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400 hover:text-rose-300 pt-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  </div>

                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <div className="flex items-center gap-2.5 px-2.5 py-1 rounded-full bg-[#1c1c23] border border-[#2b2b35]">
                      <button
                        onClick={() => onUpdateQty(item.key, -1)}
                        className="text-zinc-400 hover:text-white"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-semibold w-4 text-center">{item.quantity}</span>
                      <button
                        onClick={() => onUpdateQty(item.key, 1)}
                        className="text-zinc-400 hover:text-white"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-sm font-bold text-white">
                      {formatCurrency(item.unitPrice * item.quantity)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Summary */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">Delivery Address</h3>
                <button
                  onClick={() => onNavigate('profile')}
                  className="text-xs font-semibold text-[#f0264c] hover:underline"
                >
                  Change
                </button>
              </div>
              <div className="flex items-start gap-2.5 text-xs text-zinc-300">
                <MapPin className="w-4 h-4 text-[#f0264c] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-white">{profile.name}</p>
                  <p className="text-zinc-400 mt-0.5">{profile.address}</p>
                  <p className="text-emerald-400 font-medium mt-1">
                    Estimated arrival: {Math.max(15, eta - 3)}–{eta + 3} min
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-5 space-y-4">
              <h3 className="font-display text-base font-bold text-white">Order Summary</h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-zinc-400">
                  <span>Item Subtotal</span>
                  <span className="text-white">{formatCurrency(totals.subtotal)}</span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Delivery Charge</span>
                  <span className="text-white">
                    {totals.deliveryFee === 0 ? 'Free' : formatCurrency(totals.deliveryFee)}
                  </span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Platform &amp; Packaging Fee</span>
                  <span className="text-white">{formatCurrency(totals.packagingFee)}</span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>GST (5%)</span>
                  <span className="text-white">{formatCurrency(totals.gst)}</span>
                </div>
              </div>

              <div className="flex justify-between items-center pt-3 border-t border-[#22222a]">
                <span className="font-display text-sm font-bold text-white">Total Amount</span>
                <span className="font-display text-xl font-bold text-[#f0264c]">
                  {formatCurrency(totals.total)}
                </span>
              </div>

              <button
                disabled={isPreviewing}
                onClick={onPreviewOrder}
                className="w-full py-3 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-50 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
              >
                {isPreviewing ? 'Preparing Preview...' : 'Preview Order'}
              </button>
              <p className="text-[11px] text-center text-zinc-500">
                You will review and explicitly confirm your order on the next step.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
