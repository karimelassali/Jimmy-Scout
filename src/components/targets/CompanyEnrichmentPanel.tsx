import React, { useState } from 'react';
import { Clock, Phone, Tractor, UserRound } from 'lucide-react';
import type { CallOutcome, Company, Opportunity } from '@/packages/types/src/database.ts';
import { openingHoursLabel, prospectScore, telHref } from '@/packages/types/src/enrichment.ts';

const OUTCOMES: Array<{ id: CallOutcome; label: string }> = [
  { id: 'interested', label: '🟢 Intéressé' },
  { id: 'callback', label: '🟡 Rappeler plus tard' },
  { id: 'not_interested', label: '🔴 Pas intéressé' },
  { id: 'no_answer', label: '⚪ Pas de réponse' },
  { id: 'machine_available', label: '💰 Machine disponible' },
];
export const CompanyEnrichmentPanel: React.FC<{ company: Company; opportunities?: Opportunity[]; onRefresh: () => Promise<void> }> = ({ company, opportunities = [], onRefresh }) => {
  const [outcome, setOutcome] = useState<CallOutcome>('no_answer');
  const [note, setNote] = useState('');
  const [callback, setCallback] = useState('');
  const [saving, setSaving] = useState(false);
  const hours = openingHoursLabel(company.opening_hours);
  const score = prospectScore(company, opportunities);
  const save = async () => {
    setSaving(true);
    try {
      await fetch(`/api/companies/${company.id}/call-log`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome, note: note || null, callback_at: callback ? new Date(callback).toISOString() : null }),
      });
      setNote(''); setCallback(''); await onRefresh();
    } finally { setSaving(false); }
  };
  return (
    <div className="mt-4 space-y-4 border-t border-slate-200 pt-4" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-[#0B2240] px-2.5 py-1 font-bold text-white" title={score.reasons.map((r) => `${r.label}: ${r.points > 0 ? '+' : ''}${r.points}`).join('\n')}>
          🎯 Score {score.reasons.length ? `${score.score}/100` : '—'}
        </span>
        {hours && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700"><Clock className="h-3.5 w-3.5" />{hours}</span>}
        {telHref(company.phone) && (
          <a href={telHref(company.phone)!} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#178A5B] px-3.5 font-bold text-white hover:bg-[#12734c]">
            <Phone className="h-4 w-4" /> Appeler {company.phone}
          </a>
        )}
      </div>
      {score.reasons.length > 0 && (
        <p className="text-xs text-slate-500">{score.reasons.map((r) => `${r.label} ${r.points > 0 ? '+' : ''}${r.points}`).join(' · ')}</p>
      )}
      {(company.fleet || []).length > 0 && (
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-bold text-[#0B2240]"><Tractor className="h-4 w-4 text-[#FF6B00]" /> Parc machines détecté</h4>
          <p className="text-[11px] text-slate-400">Vu sur leur site — pas une confirmation de propriété ni de vente.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {company.fleet!.map((f, i) => (
              <a key={i} href={f.source_url || '#'} target="_blank" rel="noreferrer" title={f.evidence || 'Source'}
                className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-[#9A4A00] hover:underline">
                🚜 {f.brand}{f.model ? ` ${f.model}` : ''}{f.category ? ` · ${f.category}` : ''}
              </a>
            ))}
          </div>
        </div>
      )}
      {(company.gallery || []).length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {company.gallery!.slice(0, 3).map((g, i) => (
            <a key={i} href={g.source_url || g.url} target="_blank" rel="noreferrer" className="shrink-0">
              <img src={g.url} alt={g.alt || `Machine ${company.name}`} loading="lazy" referrerPolicy="no-referrer" className="h-24 w-36 rounded-xl object-cover" />
            </a>
          ))}
        </div>
      )}
      {(company.contacts || []).length > 0 && (
        <div className="space-y-1">
          {company.contacts!.map((c, i) => (
            <p key={i} className="flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
              <UserRound className="h-4 w-4 text-[#FF6B00]" /><b>{c.name}</b>{c.role ? <span className="text-slate-500">· {c.role}</span> : null}
              {c.email && <a className="text-[#0B2240] underline" href={`mailto:${c.email}`}>{c.email}</a>}
              {c.evidence_url && <a className="text-xs text-slate-400 underline" href={c.evidence_url} target="_blank" rel="noreferrer">source</a>}
            </p>
          ))}
        </div>
      )}
      <div className="rounded-xl bg-white p-3">
        <h4 className="text-sm font-bold text-[#0B2240]">📞 Après l’appel</h4>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {OUTCOMES.map((o) => (
            <button key={o.id} type="button" onClick={() => setOutcome(o.id)}
              className={`rounded-full px-2.5 py-1.5 text-xs font-semibold ${outcome === o.id ? 'bg-[#0B2240] text-white' : 'bg-slate-100 text-slate-700'}`}>{o.label}</button>
          ))}
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (ex. pelle dispo en mars)"
            className="h-10 min-w-0 rounded-lg border border-slate-200 px-3 text-sm" />
          <input type="datetime-local" value={callback} onChange={(e) => setCallback(e.target.value)} aria-label="Rappeler le"
            className="h-10 min-w-0 rounded-lg border border-slate-200 px-3 text-sm" />
        </div>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="mt-2 h-10 rounded-full bg-[#FF6B00] px-4 text-sm font-bold text-white disabled:opacity-50">
          {saving ? 'Enregistrement…' : 'Enregistrer l’appel'}
        </button>
        {(company.call_logs || []).slice(0, 3).map((l) => (
          <p key={l.id} className="mt-2 text-xs text-slate-500">
            {new Date(l.called_at).toLocaleString('fr-CH')} · {OUTCOMES.find((o) => o.id === l.outcome)?.label || l.outcome}
            {l.note ? ` — ${l.note}` : ''}{l.callback_at ? ` · rappel ${new Date(l.callback_at).toLocaleString('fr-CH')}` : ''}
          </p>
        ))}
      </div>
    </div>
  );
};
