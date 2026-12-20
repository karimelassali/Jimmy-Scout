import React from 'react';
import { Building2, Gauge, Briefcase, MoreHorizontal } from 'lucide-react';

export type TabId = 'control' | 'leads' | 'emails' | 'targets' | 'scanner' | 'persona' | 'guide' | 'zefix' | 'affaires' | 'plus' | 'portal';
/** 4-tab grouping: every old screen stays reachable via Plus/Affaires. */
export const TAB_GROUP: Record<TabId, TabId> = { control:'control', targets:'targets', affaires:'affaires', leads:'affaires', plus:'plus', emails:'plus', scanner:'plus', persona:'plus', guide:'plus', zefix:'plus', portal:'plus' };

interface BottomBarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  /** Actionable only: pending approvals + due callbacks. */
  accueilCount?: number;
  /** Actionable only: unread dossiers/opportunities. */
  affairesCount?: number;
  // Legacy names kept for call-site compatibility.
  leadsCount?: number;
  sentCount?: number;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  activeTab,
  onSelectTab,
  accueilCount = 0,
  affairesCount,
  leadsCount = 0,
}) => {
  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'control', label: 'Accueil', icon: <Gauge className="h-5 w-5" strokeWidth={1.75} />, badge: accueilCount },
    { id: 'targets', label: 'Entreprises', icon: <Building2 className="h-5 w-5" strokeWidth={1.75} /> },
    { id: 'affaires', label: 'Affaires', icon: <Briefcase className="h-5 w-5" strokeWidth={1.75} />, badge: affairesCount ?? leadsCount },
    { id: 'plus', label: 'Plus', icon: <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} /> },
  ];
  return (
    <nav aria-label="Navigation principale" className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E2E8F0] bg-white/95 pb-safe backdrop-blur-md md:hidden">
      <div className="mx-auto grid h-16 max-w-lg grid-cols-4 items-stretch px-1">
        {tabs.map((tab) => {
          const isActive = TAB_GROUP[activeTab] === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className="relative flex min-h-[48px] cursor-pointer flex-col items-center justify-center py-1"
            >
              {isActive && <span className="absolute inset-x-4 top-0 h-[3px] rounded-[10px] bg-[#EA580C]" />}
              <span className={`relative flex items-center justify-center ${isActive ? 'text-[#EA580C]' : 'text-[#475569]'}`}>
                {tab.icon}
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="absolute -right-3 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EA580C] px-1 text-[9px] font-bold tabular-nums text-white">
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </span>
              <span className={`mt-0.5 text-[11px] font-semibold ${isActive ? 'text-[#EA580C]' : 'text-[#475569]'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
