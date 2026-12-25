import React, { useEffect, useState } from 'react';
import { Clapperboard, FolderOpen, Home, MessageCircle, Search, User } from 'lucide-react';
import type { AppView, UserProfile } from '../types/media.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { MoguLogo } from './MoguLogo.tsx';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  user: UserProfile | null;
  unreadMessages?: number;
  onOpenMessages?: () => void;
  onOpenAuth: () => void;
}

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'clips', label: 'Clips', icon: Clapperboard },
  { id: 'library', label: 'Library', icon: FolderOpen },
  { id: 'profile', label: 'Profile', icon: User },
];

export function Navbar({
  activeView,
  onNavigate,
  user,
  unreadMessages = 0,
  onOpenMessages,
  onOpenAuth,
}: NavbarProps) {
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
          scrolled || activeView === 'clips'
            ? 'bg-[#09090B]/92 backdrop-blur-md border-b border-white/8'
            : 'bg-gradient-to-b from-[#09090B]/90 via-[#09090B]/40 to-transparent'
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-5 md:px-10 h-14 md:h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="text-lg sm:text-xl text-[#F4F4F5] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MoguLogo />
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const active =
                activeView === item.id || (item.id === 'profile' && activeView === 'admin');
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
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenMessages && (
              <button
                type="button"
                onClick={onOpenMessages}
                aria-label={
                  unreadMessages > 0
                    ? `Private messages (${unreadMessages} unread)`
                    : 'Private messages'
                }
                className="relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <MessageCircle className="w-5 h-5" />
                {unreadMessages > 0 && (
                  <span className="absolute top-1.5 right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#E11D48] text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none">
                    {unreadMessages > 99 ? '99+' : unreadMessages}
                  </span>
                )}
              </button>
            )}
            <PWAInstallButton />
            {!user && (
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

      {/* Mobile compact bottom bar (5 destinations: Home, Search, Clips, Library, Profile) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#09090B]/95 backdrop-blur-md border-t border-white/10"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-5 items-center h-14 px-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              activeView === item.id || (item.id === 'profile' && activeView === 'admin');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-md transition-colors cursor-pointer ${
                  active ? 'text-[#E11D48]' : 'text-[#A1A1AA]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="text-[10px] font-medium whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
