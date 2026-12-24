import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';
import type { CartItem, OrderConfirmation, Restaurant, UserProfile } from '../types';
import { estimateEta, formatCurrency } from '../lib/data';

type Step = 'review' | 'payment' | 'processing' | 'success';
type PayMethod = 'upi' | 'card' | 'netbanking' | 'cod';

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
  onConfirm: (extraApproved: boolean) => Promise<{ orderId: string } | null>;
  onComplete?: () => void;
}

const DEMO_UPI_APPS = ['Google Pay', 'PhonePe', 'Paytm'];
const DEMO_BANKS = ['HDFC Bank', 'ICICI Bank', 'SBI'];

export const ConfirmOrderModal: React.FC<ConfirmOrderModalProps> = ({
  restaurant,
  items,
  totals,
  profile,
  confirmation,
  isSubmitting = false,
  onCancel,
  onConfirm,
  onComplete,
}) => {
  const [step, setStep] = useState<Step>('review');
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [payMethod, setPayMethod] = useState<PayMethod>('upi');
  const [selectedUpi, setSelectedUpi] = useState('Google Pay');
  const [upiId, setUpiId] = useState('demo@twiggy');
  const [selectedBank, setSelectedBank] = useState('HDFC Bank');
  const [paymentRef, setPaymentRef] = useState('');
  const [placedOrderId, setPlacedOrderId] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  const eta = estimateEta(restaurant, items[0]?.dish.prep_minutes || 16, profile.city);
  const requiresExtra = totals.total > 2000;
  const canProceedToPay = (!requiresExtra || highValueChecked) && !isSubmitting;

  const methodLabel =
    payMethod === 'upi'
      ? `UPI · ${selectedUpi} (${upiId || 'demo@twiggy'})`
      : payMethod === 'card'
        ? 'Card · •••• 1111 (Demo Visa)'
        : payMethod === 'netbanking'
          ? `Netbanking · ${selectedBank}`
          : 'Cash on Delivery';

  const handlePayNow = async () => {
    setPayError(null);
    setStep('processing');
    const demoPayId = `pay_demo_${Math.random().toString(16).slice(2, 10)}`;
    setPaymentRef(demoPayId);

    // Realistic gateway verification animation (~1.3s)
    await new Promise((r) => setTimeout(r, 1300));

    const res = await onConfirm(highValueChecked);
    if (!res) {
      setPayError('Order could not be placed. Please review your cart and try again.');
      setStep('payment');
      return;
    }
    setPlacedOrderId(res.orderId);
    setStep('success');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-3xl bg-[#141417] border border-[#26262c] p-6 sm:p-7 shadow-2xl space-y-5">
        {/* STEP 1: EXPLICIT REVIEW & GUARDRAILS */}
        {step === 'review' && (
          <>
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
                    Review every detail below before proceeding to payment.
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-[11px] font-semibold text-amber-300 shrink-0">
                Pending Approval
              </span>
            </div>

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

            <div className="space-y-3">
              <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                Selected Items
              </p>
              <div className="max-h-36 overflow-y-auto space-y-2.5 pr-1">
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

            <div className="pt-3 border-t border-[#222228]">
              <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                Delivery Address
              </p>
              <p className="text-xs text-zinc-200 mt-1">{profile.address}</p>
            </div>

            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1a1a1f] border border-[#26262c] text-[11px] text-zinc-400">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">
                Confirmation ID:{' '}
                <code className="text-zinc-200 font-mono">{confirmation.confirmationId}</code>
              </span>
            </div>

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

            <div className="flex items-center justify-between px-4 py-3.5 rounded-2xl bg-[#1b1b20] border border-[#26262c]">
              <div>
                <p className="text-xs font-medium text-zinc-200">
                  Final Payable Total (incl. delivery &amp; GST)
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

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                onClick={onCancel}
                className="py-3 px-4 rounded-full bg-[#1a1a1f] hover:bg-[#232329] border border-[#2c2c34] text-sm font-semibold text-white transition-colors"
              >
                Go Back and Edit
              </button>
              <button
                disabled={!canProceedToPay}
                onClick={() => setStep('payment')}
                className="py-3 px-4 rounded-full bg-[#f0264c] hover:bg-[#d91d41] disabled:opacity-40 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
              >
                Proceed to Pay — {formatCurrency(totals.total)}
              </button>
            </div>
          </>
        )}

        {/* STEP 2: DEMO PAYMENT GATEWAY */}
        {step === 'payment' && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setStep('review')}
                  className="w-9 h-9 rounded-full bg-[#1e1e26] hover:bg-[#282832] flex items-center justify-center text-zinc-300"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div>
                  <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                    Twiggy Pay Secure Checkout
                  </h2>
                  <p className="text-[11px] text-zinc-400 flex items-center gap-1">
                    <Lock className="w-3 h-3 text-emerald-400" />
                    256-bit simulated gateway · {restaurant.name}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-[10px] font-bold tracking-wide text-indigo-300 shrink-0">
                DEMO MODE
              </span>
            </div>

            {payError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300">
                {payError}
              </div>
            )}

            {/* Amount Banner */}
            <div className="flex items-center justify-between px-4 py-3 rounded-2xl bg-gradient-to-r from-[#1c1c26] to-[#17171f] border border-[#2a2a38]">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                  Amount Payable
                </p>
                <p className="text-xs text-zinc-300 mt-0.5">{items.reduce((a, i) => a + i.quantity, 0)} item(s) · No real money charged</p>
              </div>
              <span className="font-display text-2xl font-extrabold text-white">
                {formatCurrency(totals.total)}
              </span>
            </div>

            {/* Method Tabs */}
            <div className="grid grid-cols-4 gap-2">
              {[
                { id: 'upi' as const, label: 'UPI', icon: Smartphone },
                { id: 'card' as const, label: 'Card', icon: CreditCard },
                { id: 'netbanking' as const, label: 'Bank', icon: Building2 },
                { id: 'cod' as const, label: 'COD', icon: Wallet },
              ].map((m) => {
                const Icon = m.icon;
                const active = payMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPayMethod(m.id)}
                    className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-2xl border text-[11px] font-semibold transition-all ${
                      active
                        ? 'bg-[#f0264c]/15 border-[#f0264c] text-white'
                        : 'bg-[#191922] border-[#262632] text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? 'text-[#f0264c]' : ''}`} />
                    {m.label}
                  </button>
                );
              })}
            </div>

            {/* Method Details */}
            <div className="rounded-2xl bg-[#101015] border border-[#23232e] p-4 space-y-3">
              {payMethod === 'upi' && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {DEMO_UPI_APPS.map((app) => (
                      <button
                        key={app}
                        type="button"
                        onClick={() => setSelectedUpi(app)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                          selectedUpi === app
                            ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                            : 'bg-[#181820] border-[#282834] text-zinc-400'
                        }`}
                      >
                        {app}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400 font-medium">Demo UPI ID</label>
                    <input
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-[#17171f] border border-[#2a2a36] text-xs text-white font-mono outline-none focus:border-[#f0264c]"
                    />
                  </div>
                </>
              )}

              {payMethod === 'card' && (
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#17171f] border border-[#2a2a36]">
                    <span className="font-mono text-zinc-200 tracking-wider">4111 •••• •••• 1111</span>
                    <span className="text-[10px] font-bold text-indigo-300">VISA TEST</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-zinc-400">
                    <div className="px-3 py-2 rounded-xl bg-[#17171f] border border-[#2a2a36]">
                      Expiry: <span className="text-zinc-200 font-mono">12/29</span>
                    </div>
                    <div className="px-3 py-2 rounded-xl bg-[#17171f] border border-[#2a2a36]">
                      CVV: <span className="text-zinc-200 font-mono">•••</span>
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    Simulated test card only — do not enter real card details.
                  </p>
                </div>
              )}

              {payMethod === 'netbanking' && (
                <div className="grid grid-cols-3 gap-2">
                  {DEMO_BANKS.map((bank) => (
                    <button
                      key={bank}
                      type="button"
                      onClick={() => setSelectedBank(bank)}
                      className={`py-2.5 px-2 rounded-xl text-xs font-medium border transition-colors ${
                        selectedBank === bank
                          ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                          : 'bg-[#181820] border-[#282834] text-zinc-400'
                      }`}
                    >
                      {bank}
                    </button>
                  ))}
                </div>
              )}

              {payMethod === 'cod' && (
                <p className="text-xs text-zinc-300">
                  Pay <strong>{formatCurrency(totals.total)}</strong> via cash or UPI QR when your order arrives.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handlePayNow()}
              className="w-full py-3.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-sm font-bold text-[#07150e] transition-colors flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
            >
              <Lock className="w-4 h-4" />
              {payMethod === 'cod'
                ? `Place COD Order — ${formatCurrency(totals.total)}`
                : `Pay ${formatCurrency(totals.total)} (Demo)`}
            </button>
          </>
        )}

        {/* STEP 3: PROCESSING */}
        {step === 'processing' && (
          <div className="py-10 flex flex-col items-center justify-center text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-[#f0264c]/15 border border-[#f0264c]/30 flex items-center justify-center">
              <Loader2 className="w-8 h-8 text-[#f0264c] animate-spin" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                {payMethod === 'cod' ? 'Confirming your order...' : 'Processing demo payment...'}
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Verifying {confirmation.confirmationId} with Twiggy Pay Sandbox
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Secured sandbox transaction
            </div>
          </div>
        )}

        {/* STEP 4: PAYMENT SUCCEEDED */}
        {step === 'success' && (
          <div className="py-6 flex flex-col items-center text-center space-y-5">
            <div className="w-20 h-20 rounded-full bg-emerald-500/15 border-2 border-emerald-400/60 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <CheckCircle2 className="w-10 h-10 text-emerald-400" />
            </div>

            <div className="space-y-1">
              <span className="inline-block px-3 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                {payMethod === 'cod' ? 'Order Confirmed' : 'Payment Succeeded (Demo)'}
              </span>
              <h2 className="font-display text-2xl font-extrabold text-white pt-1">
                {formatCurrency(totals.total)} Paid!
              </h2>
              <p className="text-xs text-zinc-400">
                Your order from <strong className="text-white">{restaurant.name}</strong> has been sent to the kitchen.
              </p>
            </div>

            <div className="w-full rounded-2xl bg-[#101015] border border-[#24242f] p-4 space-y-2 text-xs text-left">
              <div className="flex justify-between">
                <span className="text-zinc-500">Order ID</span>
                <span className="text-white font-mono font-semibold">{placedOrderId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Payment Ref</span>
                <span className="text-emerald-300 font-mono">{paymentRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Method</span>
                <span className="text-zinc-200">{methodLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Est. Delivery</span>
                <span className="text-emerald-400 font-semibold">
                  {Math.max(15, eta - 3)}–{eta + 3} min
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onComplete}
              className="w-full py-3.5 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-sm font-bold text-white transition-colors"
            >
              Track Order Live →
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
