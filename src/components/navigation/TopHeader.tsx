import React from 'react';
import { Bell, MessageCircle } from 'lucide-react';
import { TabId, TAB_GROUP } from './BottomBar.tsx';

interface TopHeaderProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  /** Actionable only: pending approvals + due callbacks (Accueil). */
  accueilCount?: number;
  /** Actionable only: unread dossiers/opportunities (Affaires). */
  affairesCount?: number;
  notificationCount?: number;
  onOpenNotifications?: () => void;
  onOpenJimmy?: () => void;
  isAgentActive?: boolean;
  // Kept for call-site compatibility; guide/inbox/install live in Plus now.
  unreadCount?: number;
  sentCount?: number;
  onPrimaryAction?: () => void;
  onOpenGuide?: () => void;
  colorMode?: 'light' | 'dark';
  onToggleColorMode?: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  activeTab,
  onSelectTab,
  accueilCount = 0,
  affairesCount = 0,
  notificationCount = 0,
  onOpenNotifications,
  onOpenJimmy,
}) => {
  const navItems: Array<{ id: TabId; label: string; count?: number }> = [
    { id: 'control', label: 'Accueil', count: accueilCount },
    { id: 'targets', label: 'Entreprises' },
    { id: 'affaires', label: 'Affaires', count: affairesCount },
    { id: 'plus', label: 'Plus' },
  ];
  const tabValue = TAB_GROUP[activeTab];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-[#E2E8F0] bg-white/95 pt-safe backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        <a
          href="#control"
          data-tour="header-wordmark"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('control');
          }}
          className="flex shrink-0 items-center gap-2"
          aria-label="JimiScout — Accueil"
        >
          <img
            src="/assets/jimiscout-logo.png"
            alt="JimiScout"
            className="h-9 w-auto max-w-[150px] rounded-lg object-contain sm:h-10"
          />
        </a>

        <nav data-tour="nav-tabs" aria-label="Navigation principale JimiScout" className="hidden items-center gap-1 md:flex">
          {navItems.map((item) => {
            const isActive = tabValue === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-10 items-center gap-1.5 rounded-[10px] px-3 text-sm font-semibold ${
                  isActive ? 'text-[#EA580C]' : 'text-[#475569] hover:bg-[#F8FAFC]'
                }`}
              >
                {item.label}
                {item.count !== undefined && item.count > 0 && (
                  <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EA580C] px-1 text-[10px] font-bold tabular-nums text-white">
                    {item.count > 9 ? '9+' : item.count}
                  </span>
                )}
                {isActive && <span className="absolute inset-x-3 -bottom-[13px] h-[3px] rounded-[10px] bg-[#EA580C]" />}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          {onOpenJimmy && (
            <button
              type="button"
              onClick={onOpenJimmy}
              title="Discuter avec l’assistant Jimmy"
              className="flex h-10 items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <MessageCircle className="h-4 w-4 text-[#EA580C]" strokeWidth={1.75} />
              Jimmy
            </button>
          )}
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="Activité et alertes"
              title="Activité et alertes"
              className="relative flex h-10 w-10 items-center justify-center rounded-[10px] text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Bell className="h-5 w-5" strokeWidth={1.75} />
              {notificationCount > 0 && (
                <span aria-hidden="true" className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#EA580C]" />
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
