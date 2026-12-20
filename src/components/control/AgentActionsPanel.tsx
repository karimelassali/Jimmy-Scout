import React, { useEffect, useState } from 'react';
import { AgentAction } from '@/packages/types/src/database.ts';
import { Check, X } from 'lucide-react';

const TYPE_FR: Record<string, string> = {
  follow_up_1: 'Premier suivi par courriel',
  follow_up_final: 'Dernier suivi par courriel',
  qualification_reply: 'Demander les informations manquantes',
  daily_briefing: 'Résumé du jour',
  watchlist_match: 'Machine correspondante trouvée',
};

/** "21 déc. · 09h15" — never seconds, never system metadata. */
export function formatActionDate(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' });
  const time = d
    .toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' })
    .replace(':', 'h');
  return `${day} · ${time}`;
}

/** Only the next scheduled step per company — duplicate follow-ups collapse. */
export function dedupeActions(actions: AgentAction[]): AgentAction[] {
  const sorted = [...actions].sort((a, b) =>
    String(a.scheduled_for).localeCompare(String(b.scheduled_for))
  );
  const seen = new Set<string>();
  return sorted.filter((action) => {
    const key = action.company_id || action.lead_id || action.recipient_email || action.title;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const AgentActionsPanel: React.FC<{
  onCountChange?: (pending: number) => void;
}> = ({ onCountChange }) => {
  const [actions, setActions] = useState<AgentAction[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    const res = await fetch('/api/agent-actions');
    if (res.ok) setActions(await res.json());
  };
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const visible = dedupeActions(
    actions.filter((item) => item.status === 'pending_approval' || item.status === 'scheduled')
  ).slice(0, 6);
  const pendingCount = visible.filter((a) => a.status === 'pending_approval').length;

  useEffect(() => {
    onCountChange?.(pendingCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount]);

  const update = async (id: string, status: 'scheduled' | 'cancelled') => {
    setBusyId(id);
    try {
      await fetch(`/api/agent-actions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (visible.length === 0) return null;

  return (
    <section aria-label="Actions à valider" className="space-y-3">
      <h2 className="text-[17px] font-semibold text-[#0F172A]">
        À valider{' '}
        <span className="text-[13px] font-medium tabular-nums text-[#94A3B8]">({pendingCount})</span>
      </h2>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {visible.map((action) => {
          const name = action.title.includes('·')
            ? action.title.split('·').slice(1).join('·').trim()
            : action.title;
          return (
            <article
              key={action.id}
              className="rounded-xl border border-[#E2E8F0] bg-white p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 text-[15px] font-semibold leading-snug text-[#0F172A]">
                  {name}
                </h3>
                <time className="shrink-0 text-[13px] font-medium tabular-nums text-[#475569]">
                  {formatActionDate(action.scheduled_for)}
                </time>
              </div>
              <p className="mt-1 text-[13px] font-medium leading-5 text-[#475569]">
                {TYPE_FR[action.type] || action.title}
                {action.reason ? ` — ${action.reason}` : ''}
              </p>
              <div className="mt-3 flex gap-2">
                {action.status === 'pending_approval' ? (
                  <button
                    type="button"
                    disabled={busyId === action.id}
                    onClick={() => void update(action.id, 'scheduled')}
                    className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[#EA580C] text-sm font-semibold text-white disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" strokeWidth={1.75} /> Valider
                  </button>
                ) : (
                  <span className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[#F0FDF4] text-sm font-semibold text-[#15803D]">
                    <Check className="h-4 w-4" strokeWidth={1.75} /> Programmée
                  </span>
                )}
                <button
                  type="button"
                  disabled={busyId === action.id}
                  onClick={() => void update(action.id, 'cancelled')}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-50"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} /> Annuler
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
