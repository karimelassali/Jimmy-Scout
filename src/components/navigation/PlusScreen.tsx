import React, { useState } from 'react';
import {
  Bell,
  Camera,
  ChevronRight,
  Compass,
  Download,
  Inbox,
  Landmark,
  MailCheck,
  MailPlus,
  SlidersHorizontal,
  Tractor,
} from 'lucide-react';
import type { TabId } from './BottomBar.tsx';
import { PWAInstallButton } from '../pwa/PWAInstallButton.tsx';

const ITEMS: Array<{ id: TabId; label: string; hint: string; icon: React.ReactNode }> = [
  { id: 'leads', label: 'Dossiers', hint: 'Offres et négociations', icon: <Inbox className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'emails', label: 'Envoyés', hint: 'Historique des courriels', icon: <MailCheck className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'scanner', label: 'Scanner', hint: 'Carte de visite → entreprise', icon: <Camera className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'zefix', label: 'Zefix', hint: 'Vérifier une entreprise', icon: <Landmark className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'persona', label: 'Réglages', hint: 'Profil, lettres, interrupteurs', icon: <SlidersHorizontal className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'guide', label: 'Guide', hint: 'Comment ça marche', icon: <Compass className="h-5 w-5" strokeWidth={1.75} /> },
  { id: 'portal', label: 'Portail vendeur', hint: 'Page publique à partager', icon: <Tractor className="h-5 w-5" strokeWidth={1.75} /> },
];

export const PlusScreen: React.FC<{
  onSelectTab: (tab: TabId) => void;
  onPrimaryAction?: () => void;
}> = ({ onSelectTab, onPrimaryAction }) => {
  const [testState, setTestState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');

  const testAlert = async () => {
    setTestState('busy');
    try {
      const res = await fetch('/api/test-telegram', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        setTestState('done');
        setTestMessage(data.message || `Alerte de test envoyée sur Telegram (@${data.botUsername || 'Jimy_scout_bot'}).`);
      } else {
        setTestState('error');
        setTestMessage(data.message || data.error || 'Impossible d’envoyer l’alerte Telegram.');
      }
    } catch {
      setTestState('error');
      setTestMessage('Alerte impossible — vérifiez la connexion.');
    }
  };

  const rowClass =
    'flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F8FAFC]';
  const iconClass =
    'flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-orange-50 text-[#EA580C]';

  return (
    <div className="space-y-4 pb-24 pt-1 md:pb-12">
      <h1 className="text-[22px] font-bold leading-tight text-[#0F172A]">Plus</h1>

      <section aria-label="Outils" className="-mx-4 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] bg-white sm:mx-0 sm:rounded-xl sm:border">
        {ITEMS.map((item) => (
          <button key={item.id} type="button" onClick={() => onSelectTab(item.id)} className={rowClass}>
            <span className={iconClass}>{item.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-[#0F172A]">{item.label}</span>
              <span className="block truncate text-[13px] font-medium text-[#475569]">{item.hint}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#94A3B8]" strokeWidth={1.75} />
          </button>
        ))}
      </section>

      <section aria-label="Actions" className="-mx-4 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] bg-white sm:mx-0 sm:rounded-xl sm:border">
        {onPrimaryAction && (
          <button type="button" onClick={onPrimaryAction} className={rowClass}>
            <span className={iconClass}><MailPlus className="h-5 w-5" strokeWidth={1.75} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-[#0F172A]">Coller une réponse</span>
              <span className="block truncate text-[13px] font-medium text-[#475569]">Créer un dossier depuis une réponse reçue</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#94A3B8]" strokeWidth={1.75} />
          </button>
        )}
        <div>
          <button type="button" onClick={() => void testAlert()} disabled={testState === 'busy'} className={`${rowClass} disabled:opacity-50`}>
            <span className={iconClass}><Bell className="h-5 w-5" strokeWidth={1.75} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-[#0F172A]">Tester l’alerte</span>
              <span className="block truncate text-[13px] font-medium text-[#475569]">Envoyer une alerte Telegram de test</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#94A3B8]" strokeWidth={1.75} />
          </button>
          {testMessage && (
            <p className={`px-4 pb-3 text-[13px] font-medium ${testState === 'error' ? 'text-red-700' : 'text-[#15803D]'}`}>
              {testMessage}
            </p>
          )}
        </div>
        <a href="/api/companies/export-csv" download className={rowClass}>
          <span className={iconClass}><Download className="h-5 w-5" strokeWidth={1.75} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-[#0F172A]">Exporter CSV</span>
            <span className="block truncate text-[13px] font-medium text-[#475569]">Télécharger la liste des entreprises</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-[#94A3B8]" strokeWidth={1.75} />
        </a>
        <div className="flex min-h-[64px] items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-[#0F172A]">Installer l’application</span>
            <span className="block truncate text-[13px] font-medium text-[#475569]">Ajouter JimiScout à l’écran d’accueil</span>
          </span>
          <PWAInstallButton />
        </div>
      </section>
    </div>
  );
};
