import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, ShieldCheck } from 'lucide-react';
import type { CartItem, OrderConfirmation, Restaurant, UserProfile } from '../types';
import { estimateEta, formatCurrency } from '../lib/data';

interface ConfirmOrderModalProps {
  restaurant: Restaurant;
  items: CartItem[];
  totals: {
    subtotal: number;
    deliveryFee: number;
    packagingFee: number;
    gst: number;
    total: number;
  };
  profile: UserProfile;
  confirmation: OrderConfirmation;
  isSubmitting?: boolean;
  onCancel: () => void;
  onConfirm: (extraApproved: boolean) => void;
}

export const ConfirmOrderModal: React.FC<ConfirmOrderModalProps> = ({
  restaurant,
  items,
  totals,
  profile,
  confirmation,
  isSubmitting = false,
  onCancel,
  onConfirm,
}) => {
  const [highValueChecked, setHighValueChecked] = useState(false);
  const eta = estimateEta(restaurant, items[0]?.dish.prep_minutes || 16, profile.city);
  const requiresExtra = totals.total > 2000;
  const canSubmit = (!requiresExtra || highValueChecked) && !isSubmitting;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-3xl bg-[#141417] border border-[#26262c] p-6 sm:p-7 shadow-2xl space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-[#f0264c] flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5 text-white" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                Explicit Confirmation Required
              </h2>
              <p className="text-xs text-zinc-400">
                Review every detail below before placing your order.
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-[11px] font-semibold text-amber-300 shrink-0">
            Pending Approval
          </span>
        </div>

        {/* Restaurant & ETA */}
        <div className="flex items-center justify-between py-3.5 border-y border-[#222228]">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
              Restaurant
            </p>
            <p className="text-sm font-bold text-white mt-0.5">{restaurant.name}</p>
            <p className="text-xs text-zinc-400">{restaurant.city}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
              Est. Delivery
            </p>
            <p className="text-sm font-bold text-emerald-400 mt-0.5">
              {Math.max(15, eta - 3)}–{eta + 3} min
            </p>
          </div>
        </div>

        {/* Items */}
        <div className="space-y-3">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
            Selected Items
          </p>
          <div className="max-h-40 overflow-y-auto space-y-2.5 pr-1">
            {items.map((item) => (
              <div key={item.key} className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">
                    {item.quantity}× {item.dish.name}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {item.portion} · {item.spicePreference}
                    {item.addons.length > 0
                      ? ` · + ${item.addons.map((a) => a.name).join(', ')}`
                      : ''}
                  </p>
                </div>
                <span className="text-sm font-semibold text-white shrink-0">
                  {formatCurrency(item.unitPrice * item.quantity)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Address */}
        <div className="pt-3 border-t border-[#222228]">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
            Delivery Address
          </p>
          <p className="text-xs text-zinc-200 mt-1">{profile.address}</p>
        </div>

        {/* Confirmation ID badge */}
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1a1a1f] border border-[#26262c] text-[11px] text-zinc-400">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate">
            Confirmation ID: <code className="text-zinc-200 font-mono">{confirmation.confirmationId}</code>
          </span>
        </div>

        {/* > ₹2,000 Extra Guardrail */}
        {requiresExtra && (
          <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 cursor-pointer">
            <input
              type="checkbox"
              checked={highValueChecked}
              onChange={(e) => setHighValueChecked(e.target.checked)}
              className="mt-0.5 accent-[#f0264c]"
            />
            <div className="text-xs text-amber-200">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                High-Value Order Confirmation (Over ₹2,000)
              </p>
              <p className="mt-0.5 text-amber-200/80">
                Your order total exceeds ₹2,000. Please check this box to explicitly approve this amount.
              </p>
            </div>
          </label>
        )}

        {/* Total box */}
        <div className="flex items-center justify-between px-4 py-3.5 rounded-2xl bg-[#1b1b20] border border-[#26262c]">
          <div>
            <p className="text-xs font-medium text-zinc-200">
              Final Payable Total (incl. delivery & GST)
            </p>
            <p className="text-[11px] text-zinc-500 flex items-center gap-1 mt-0.5">
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              Verified against cart state
            </p>
          </div>
          <span className="font-display text-2xl font-bold text-[#f0264c]">
            {formatCurrency(totals.total)}
          </span>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-2 gap-3 pt-1">
          <button
            disabled={isSubmitting}
            onClick={onCancel}
            className="py-3 px-4 rounded-full bg-[#1a1a1f] hover:bg-[#232329] border border-[#2c2c34] disabled:opacity-40 text-sm font-semibold text-white transition-colors"
          >
            Go Back and Edit
          </button>
          <button
            disabled={!canSubmit}
            onClick={() => onConfirm(highValueChecked)}
            className="py-3 px-4 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
          >
            {isSubmitting ? 'Placing Order...' : `Confirm Order — ${formatCurrency(totals.total)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
