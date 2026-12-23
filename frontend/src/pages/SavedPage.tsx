import React from 'react';
import { Bookmark, Star } from 'lucide-react';
import type { AppPage, Restaurant } from '../types';
import { priceBandLabel, stripPromptInjection } from '../lib/data';
import { getCuisineImage } from '../lib/images';

interface SavedPageProps {
  restaurants: Restaurant[];
  savedIds: string[];
  onToggleSave: (id: string) => void;
  onSelectCuisine: (c: string) => void;
  onNavigate: (page: AppPage) => void;
}

export const SavedPage: React.FC<SavedPageProps> = ({
  restaurants,
  savedIds,
  onToggleSave,
  onSelectCuisine,
  onNavigate,
}) => {
  const saved = restaurants.filter((r) => savedIds.includes(r.id));

  return (
    <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 py-8 space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-white">Saved Restaurants</h1>
        <p className="text-xs text-zinc-400 mt-1">Your bookmarked kitchens for quick re-ordering.</p>
      </div>

      {saved.length === 0 ? (
        <div className="rounded-3xl bg-[#141418] border border-[#24242d] p-14 text-center space-y-3">
          <Bookmark className="w-7 h-7 text-zinc-500 mx-auto" />
          <h2 className="font-display text-lg font-bold text-white">No saved restaurants yet</h2>
          <p className="text-xs text-zinc-400">
            Tap the bookmark or heart icon on any restaurant or dish card to save it here.
          </p>
          <button
            onClick={() => onNavigate('menu')}
            className="mt-2 px-5 py-2.5 rounded-full bg-[#f0264c] text-xs font-semibold text-white"
          >
            Explore Restaurants
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {saved.map((r) => (
            <div
              key={r.id}
              onClick={() => {
                onSelectCuisine(r.cuisine);
                onNavigate('menu');
              }}
              className="cursor-pointer rounded-2xl bg-[#151519] border border-[#24242b] hover:border-[#3c3c47] overflow-hidden"
            >
              <div className="relative h-40">
                <img
                  src={getCuisineImage(r.cuisine)}
                  alt={r.name}
                  className="w-full h-full object-cover"
                />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSave(r.id);
                  }}
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/70 flex items-center justify-center"
                >
                  <Bookmark className="w-3.5 h-3.5 fill-[#f0264c] text-[#f0264c]" />
                </button>
              </div>
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-white truncate">{r.name}</h3>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                    {r.rating.toFixed(1)}
                    <Star className="w-3 h-3 fill-emerald-400" />
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 truncate">
                  {stripPromptInjection(r.description)}
                </p>
                <p className="text-[11px] text-zinc-500">
                  {r.city} · {priceBandLabel(r.price_band)} ·{' '}
                  <span className={r.is_open ? 'text-emerald-400' : 'text-amber-400'}>
                    {r.is_open ? 'Open now' : 'Closed'}
                  </span>
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
