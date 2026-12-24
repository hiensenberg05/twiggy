import React from 'react';
import {
  CheckCircle2,
  Clock,
  FastForward,
  Package,
  Receipt,
  XCircle,
} from 'lucide-react';
import type { AppPage, Order, OrderStatus } from '../types';
import { formatCurrency } from '../lib/data';

const LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_LABEL: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

interface OrdersPageProps {
  orders: Order[];
  onAdvanceOrder: (orderId: string) => void;
  onCancelOrder: (orderId: string) => void;
  onTrackInChat: (order: Order) => void;
  onNavigate: (page: AppPage) => void;
}

export const OrdersPage: React.FC<OrdersPageProps> = ({
  orders,
  onAdvanceOrder,
  onCancelOrder,
  onTrackInChat,
  onNavigate,
}) => {
  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-8 space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-white">Your Orders</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Live status progression: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
          </p>
        </div>
        <button
          onClick={() => onNavigate('chat')}
          className="px-4 py-2 rounded-full bg-[#f0264c] hover:bg-[#d91d41] text-xs font-semibold text-white transition-colors"
        >
          New Order with Genie
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-14 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#1c1c23] flex items-center justify-center mx-auto text-zinc-500">
            <Receipt className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-white">No orders yet</h2>
          <p className="text-xs text-zinc-400">
            Once you confirm an order through Preview → Explicit Confirmation, track it live here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const currentIdx = LIFECYCLE.indexOf(order.status);
            const isCancelled = order.status === 'CANCELLED';
            const canCancel =
              !isCancelled &&
              order.status !== 'DELIVERED' &&
              order.status !== 'OUT_FOR_DELIVERY';
            const canAdvance = !isCancelled && currentIdx >= 0 && currentIdx < LIFECYCLE.length - 1;

            return (
              <div
                key={order.id}
                className="rounded-3xl bg-[#141418] border border-[#24242d] p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <Package className="w-4 h-4 text-[#f0264c]" />
                      <h2 className="font-display text-base font-bold text-white">
                        {order.restaurant.name}
                      </h2>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isCancelled
                            ? 'bg-rose-500/15 text-rose-400'
                            : order.status === 'DELIVERED'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {STATUS_LABEL[order.status]}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      Order <code className="text-zinc-200">{order.id}</code> · Confirmation{' '}
                      <code className="text-zinc-300">{order.confirmationId.slice(0, 14)}…</code> ·{' '}
                      {new Date(order.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="font-display text-lg font-bold text-white">
                      {formatCurrency(order.total)}
                    </p>
                    <p className="text-[11px] text-zinc-400 flex items-center justify-end gap-1">
                      <Clock className="w-3 h-3" />
                      ETA {order.etaMinutes} min
                    </p>
                  </div>
                </div>

                {/* Status Timeline */}
                {!isCancelled ? (
                  <div className="grid grid-cols-5 gap-2 pt-1">
                    {LIFECYCLE.map((step, idx) => {
                      const done = idx <= currentIdx;
                      return (
                        <div key={step} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done ? 'bg-[#f0264c]' : 'bg-[#26262f]'
                            }`}
                          />
                          <p
                            className={`text-[10px] font-medium flex items-center gap-1 ${
                              done ? 'text-white' : 'text-zinc-500'
                            }`}
                          >
                            {done && <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />}
                            <span className="truncate">{STATUS_LABEL[step]}</span>
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
                    <XCircle className="w-4 h-4 shrink-0" />
                    This order was cancelled.
                  </div>
                )}

                {/* Items summary */}
                <div className="text-xs text-zinc-300 border-t border-[#1e1e26] pt-3">
                  {order.items.map((i) => `${i.quantity}× ${i.dish.name}`).join(' · ')}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-zinc-500 truncate max-w-md">
                    Delivering to: {order.address}
                  </p>
                  <div className="flex items-center gap-2">
                    {!isCancelled && (
                      <button
                        onClick={() => onTrackInChat(order)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#f0264c]/15 hover:bg-[#f0264c]/25 border border-[#f0264c]/40 text-[11px] font-semibold text-rose-300 transition-colors"
                      >
                        Track Live in Chat
                      </button>
                    )}
                    {canAdvance && (
                      <button
                        onClick={() => onAdvanceOrder(order.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1d1d24] hover:bg-[#262630] border border-[#2f2f3a] text-[11px] font-semibold text-zinc-200 transition-colors"
                      >
                        <FastForward className="w-3 h-3 text-[#f0264c]" />
                        Simulate Next Status
                      </button>
                    )}
                    {canCancel && (
                      <button
                        onClick={() => onCancelOrder(order.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] font-semibold text-rose-300 transition-colors"
                      >
                        <XCircle className="w-3 h-3" />
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
