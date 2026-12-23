import React from 'react';
import {
  MapPin,
  Search,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import type { AppPage, UserProfile } from '../types';

interface NavbarProps {
  page: AppPage;
  onNavigate: (page: AppPage) => void;
  search: string;
  onSearchChange: (val: string) => void;
  cartCount: number;
  profile: UserProfile;
}

export const Navbar: React.FC<NavbarProps> = ({
  page,
  onNavigate,
  search,
  onSearchChange,
  cartCount,
  profile,
}) => {
  const navLinks: Array<{ id: AppPage; label: string; sparkle?: boolean }> = [
    { id: 'discover', label: 'Discover' },
    { id: 'menu', label: 'Restaurants' },
    { id: 'chat', label: 'Genie AI', sparkle: true },
    { id: 'orders', label: 'Orders' },
  ];

  return (
    <header className="sticky top-0 z-40 glass-nav border-b border-[#222228]">
      <div className="w-full px-4 sm:px-8 lg:px-12 xl:px-16 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <button
          onClick={() => onNavigate('discover')}
          className="flex items-center gap-2.5 shrink-0 group"
        >
          <span className="w-8 h-8 rounded-xl bg-[#f0264c] flex items-center justify-center shadow-lg shadow-[#f0264c]/25 group-hover:scale-105 transition-transform">
            <Sparkles className="w-4 h-4 text-white" />
          </span>
          <span className="font-display font-bold text-lg tracking-tight text-white">
            Twiggy <span className="text-[#f0264c]">Genie</span>
          </span>
        </button>

        {/* Center links */}
        <nav className="hidden md:flex items-center gap-1 shrink-0">
          {navLinks.map((link) => {
            const active = page === link.id;
            return (
              <button
                key={link.id}
                onClick={() => onNavigate(link.id)}
                className={`px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  active
                    ? link.sparkle
                      ? 'text-[#f0264c] bg-[#f0264c]/10'
                      : 'text-white bg-white/10'
                    : link.sparkle
                      ? 'text-[#f0264c]/90 hover:text-[#f0264c] hover:bg-[#f0264c]/10'
                      : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {link.sparkle && <Sparkles className="w-3.5 h-3.5" />}
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Right actions */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#16161a] border border-[#26262c] text-xs text-zinc-300 whitespace-nowrap">
            <MapPin className="w-3.5 h-3.5 text-[#f0264c]" />
            <span>{profile.city}</span>
          </div>

          <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#16161a] border border-[#26262c] focus-within:border-[#f0264c]/60 transition-colors w-44 xl:w-56">
            <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <input
              value={search}
              onChange={(e) => {
                onSearchChange(e.target.value);
                if (page === 'discover' && e.target.value.trim().length > 0) {
                  onNavigate('menu');
                }
              }}
              placeholder="Search biryani, paneer..."
              className="bg-transparent text-xs text-white placeholder-zinc-500 outline-none w-full"
            />
          </div>

          <button
            onClick={() => onNavigate('cart')}
            className="relative flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#16161a] border border-[#26262c] hover:border-zinc-600 text-xs font-medium text-white transition-colors"
            title="View Cart"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cart</span>
            {cartCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#f0264c] text-[10px] font-bold flex items-center justify-center text-white">
                {cartCount}
              </span>
            )}
          </button>

          <button
            onClick={() => onNavigate('profile')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium whitespace-nowrap transition-colors ${
              page === 'profile'
                ? 'bg-[#f0264c] border-[#f0264c] text-white'
                : 'bg-white text-black border-white hover:bg-zinc-200'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {profile.loggedIn ? profile.name.split(' ')[0] : 'Sign in'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};
