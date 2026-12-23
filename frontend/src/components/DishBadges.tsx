import React from 'react';
import { Flame } from 'lucide-react';
import type { VegType } from '../types';
import { spiceLabel } from '../lib/data';

export const DietBadge: React.FC<{ vegType: VegType; jain?: boolean }> = ({
  vegType,
  jain,
}) => {
  if (jain) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
        Jain · Veg
      </span>
    );
  }
  if (vegType === 'veg') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
        Veg
      </span>
    );
  }
  if (vegType === 'egg') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-amber-500/15 text-amber-400 border border-amber-500/25">
        Egg
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-rose-500/15 text-rose-400 border border-rose-500/25">
      Non-Veg
    </span>
  );
};

export const SpiceBadge: React.FC<{ level: number }> = ({ level }) => {
  if (level < 3) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400">
      <Flame className="w-3 h-3" />
      {spiceLabel(level)}
    </span>
  );
};
