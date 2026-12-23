import React, { useEffect, useState } from 'react';
import { Film, FolderOpen, Home, Server, Shield, Tv, User } from 'lucide-react';
import type { AppView, UserProfile } from '../types/media.ts';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  user: UserProfile | null;
  onOpenAuth: () => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'series', label: 'TV Shows', icon: Tv },
  { id: 'library', label: 'My Library', icon: FolderOpen },
  { id: 'servers', label: 'My Server', icon: Server },
];

export function Navbar({ activeView, onNavigate, user, onOpenAuth }: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 28);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
          scrolled
            ? 'bg-[#09090B]/92 backdrop-blur-md border-b border-white/8'
            : 'bg-gradient-to-b from-[#09090B]/90 via-[#09090B]/40 to-transparent'
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-5 md:px-10 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="font-display text-lg font-extrabold tracking-[0.14em] text-[#F4F4F5] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            CINEVAULT
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-white' : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-0.5 h-[2px] bg-[#E11D48] rounded-full" />
                  )}
                </button>
              );
            })}
            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate('admin')}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'admin' ? 'text-white' : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                Admin
                {activeView === 'admin' && (
                  <span className="absolute left-0 right-0 -bottom-0.5 h-[2px] bg-[#E11D48] rounded-full" />
                )}
              </button>
            )}
          </nav>

          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className={`flex items-center gap-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer px-3 py-1.5 rounded-lg ${
                  activeView === 'profile'
                    ? 'bg-white/12 text-white'
                    : 'text-[#E4E4E7] hover:bg-white/8'
                }`}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-full object-cover"
                  />
                ) : (
                  <User className="w-4 h-4" />
                )}
                <span className="hidden sm:inline max-w-[120px] truncate">
                  {user.displayName.split(' ')[0]}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-4 py-2 text-xs font-semibold tracking-wide bg-[#F4F4F5] text-[#09090B] rounded-lg hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile compact bottom bar (<= 15% viewport height) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#09090B]/95 backdrop-blur-md border-t border-white/10 px-1 py-1.5"
        aria-label="Mobile navigation"
      >
        <div className="flex items-center justify-around">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex flex-col items-center gap-1 min-w-[54px] py-1.5 rounded-md transition-colors ${
                  active ? 'text-[#E11D48]' : 'text-[#A1A1AA]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  {item.label === 'My Library' ? 'Library' : item.label === 'My Server' ? 'Server' : item.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => (user?.role === 'admin' && activeView !== 'admin' ? onNavigate('admin') : onNavigate('profile'))}
            className={`flex flex-col items-center gap-1 min-w-[54px] py-1.5 rounded-md transition-colors ${
              activeView === 'profile' || activeView === 'admin' ? 'text-[#E11D48]' : 'text-[#A1A1AA]'
            }`}
          >
            {user?.role === 'admin' && activeView !== 'admin' ? (
              <Shield className="w-4 h-4" />
            ) : (
              <User className="w-4 h-4" />
            )}
            <span className="text-[10px] font-medium whitespace-nowrap">
              {user?.role === 'admin' && activeView !== 'admin' ? 'Admin' : 'Profile'}
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
