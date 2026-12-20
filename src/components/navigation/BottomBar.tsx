import React from 'react';
import { Gauge, Building2, Banknote, Menu } from 'lucide-react';

export type TabId = 'control' | 'leads' | 'emails' | 'targets' | 'scanner' | 'persona' | 'guide' | 'zefix' | 'affaires' | 'plus' | 'portal';
/** 4-tab grouping (Gemini, Dec 2026): every old screen stays reachable via Plus/Affaires. */
export const TAB_GROUP: Record<TabId, TabId> = { control:'control', targets:'targets', affaires:'affaires', leads:'affaires', plus:'plus', emails:'plus', scanner:'plus', persona:'plus', guide:'plus', zefix:'plus', portal:'plus' };

interface BottomBarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  leadsCount?: number;
  sentCount?: number;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  activeTab,
  onSelectTab,
  leadsCount = 0,
  sentCount = 0,
}) => {
  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'control', label: 'Accueil', icon: <Gauge className="w-5 h-5" /> },
    { id: 'targets', label: 'Entreprises', icon: <Building2 className="w-5 h-5" /> },
    { id: 'affaires', label: 'Affaires', icon: <Banknote className="w-5 h-5" />, badge: leadsCount },
    { id: 'plus', label: 'Plus', icon: <Menu className="w-5 h-5" />, badge: sentCount },
  ];
  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200">
      <div className="grid grid-cols-4 items-center h-16 max-w-lg mx-auto px-1">
        {tabs.map((tab) => {
          const isActive = TAB_GROUP[activeTab] === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className="flex flex-col items-center justify-center min-h-[48px] py-1 transition-colors cursor-pointer"
            >
              <div
                className={`relative flex items-center justify-center w-11 h-7 rounded-full transition-colors ${
                  isActive
                    ? 'bg-[#FFF0E5] text-[#FF6B00]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.icon}
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-[16px] flex items-center justify-center bg-[#FF6B00] text-white text-[9px] font-mono font-semibold rounded-full tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </div>
              <span
                className={`text-[10px] mt-0.5 tracking-tight ${
                  isActive ? 'text-[#FF6B00] font-bold' : 'text-slate-600'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
