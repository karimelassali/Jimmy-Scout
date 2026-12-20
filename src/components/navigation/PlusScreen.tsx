import React from 'react';
import { Camera, Compass, Inbox, Landmark, MailCheck, SlidersHorizontal, Tractor } from 'lucide-react';
import type { TabId } from './BottomBar.tsx';

const ITEMS: Array<{ id: TabId; label: string; hint: string; icon: React.ReactNode }> = [
  { id: 'leads', label: 'Dossiers', hint: 'Offres et négociations', icon: <Inbox className="h-6 w-6" /> },
  { id: 'emails', label: 'Envoyés', hint: 'Historique des courriels', icon: <MailCheck className="h-6 w-6" /> },
  { id: 'scanner', label: 'Scanner', hint: 'Carte de visite → entreprise', icon: <Camera className="h-6 w-6" /> },
  { id: 'zefix', label: 'Zefix', hint: 'Vérifier une entreprise', icon: <Landmark className="h-6 w-6" /> },
  { id: 'persona', label: 'Réglages', hint: 'Profil, lettres, interrupteurs', icon: <SlidersHorizontal className="h-6 w-6" /> },
  { id: 'guide', label: 'Guide', hint: 'Comment ça marche', icon: <Compass className="h-6 w-6" /> },
  { id: 'portal', label: 'Portail vendeur', hint: 'Page publique à partager', icon: <Tractor className="h-6 w-6" /> },
];
export const PlusScreen: React.FC<{ onSelectTab: (tab: TabId) => void }> = ({ onSelectTab }) => (
  <div className="space-y-4 pb-24 pt-2 md:pb-12">
    <h1 className="font-heading text-3xl font-medium text-[#0B2240]">☰ Plus</h1>
    <div className="grid gap-3 sm:grid-cols-2">
      {ITEMS.map((item) => (
        <button key={item.id} onClick={() => onSelectTab(item.id)}
          className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left hover:bg-[#EAF0F8]">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#FFF0E5] text-[#FF6B00]">{item.icon}</span>
          <span className="min-w-0"><span className="block font-bold text-[#0B2240]">{item.label}</span>
          <span className="block truncate text-sm text-slate-500">{item.hint}</span></span>
        </button>
      ))}
    </div>
  </div>
);
