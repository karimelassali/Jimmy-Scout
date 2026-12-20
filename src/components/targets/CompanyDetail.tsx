import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Globe,
  Mail,
  MapPin,
  MoreHorizontal,
  Navigation,
  Pencil,
  Phone,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { CallOutcome, Company, Opportunity } from '@/packages/types/src/database.ts';
import { openingHoursLabel, prospectScore, telHref } from '@/packages/types/src/enrichment.ts';
import {
  getCompanyAddressLine,
  getCompanyInitials,
  getCompanyLogoSources,
  getCompanyMapsUrl,
  getCompanyStatus,
  getDisplayCity,
} from './targets-helpers.ts';

export const STATUS_FR: Record<string, { label: string; dot: string; text: string }> = {
  ready: { label: 'Prête', dot: 'bg-[#15803D]', text: 'text-[#15803D]' },
  to_verify: { label: 'À vérifier', dot: 'bg-amber-500', text: 'text-amber-700' },
  no_email: { label: 'Sans e-mail', dot: 'bg-[#94A3B8]', text: 'text-[#475569]' },
  refused: { label: 'Refus (STOP)', dot: 'bg-red-600', text: 'text-red-700' },
};

export function companyMeta(company: Company): React.ReactNode {
  const status = STATUS_FR[getCompanyStatus(company)];
  return (
    <>
      {getDisplayCity(company)} ({company.canton}) · {(company.language || 'de').toUpperCase()} ·{' '}
      <span className={`inline-flex items-center gap-1.5 font-semibold ${status.text}`}>
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${status.dot}`} />
        {status.label}
      </span>
    </>
  );
}

/** Logo 40×40 (list) / 56×56 (detail); 2-letter slate monogram fallback, never empty. */
export const CompanyLogo: React.FC<{
  company: Company;
  size?: 40 | 56;
  onExpand: (company: Company, src: string) => void;
}> = ({ company, size = 40, onExpand }) => {
  const sources = getCompanyLogoSources(company);
  const [sourceIndex, setSourceIndex] = useState(0);
  const src = sources[sourceIndex];
  const box = size === 56 ? 'h-14 w-14 text-base' : 'h-10 w-10 text-[13px]';
  if (!src) {
    return (
      <span
        aria-hidden="true"
        className={`flex ${box} shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-slate-100 font-bold text-[#475569]`}
      >
        {getCompanyInitials(company.name)}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onExpand(company, src);
      }}
      title={`Agrandir le logo de ${company.name}`}
      aria-label={`Agrandir le logo de ${company.name}`}
      className={`flex ${box} shrink-0 cursor-zoom-in items-center justify-center overflow-hidden rounded-lg border border-[#E2E8F0] bg-white p-0.5 focus:outline-none focus:ring-2 focus:ring-[#EA580C]`}
    >
      <img
        src={src}
        alt={`Logo ${company.name}`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setSourceIndex((i) => i + 1)}
        className="max-h-full max-w-full object-contain [filter:drop-shadow(0_0_1.5px_rgba(15,23,42,0.65))]"
      />
    </button>
  );
};

const OUTCOMES: Array<{ id: CallOutcome; label: string; dot: string; classes: string; selected: string }> = [
  { id: 'interested', label: 'Intéressé', dot: 'bg-[#15803D]', classes: 'border-emerald-200 bg-emerald-50 text-emerald-800', selected: 'ring-2 ring-[#15803D]' },
  { id: 'callback', label: 'Rappeler plus tard', dot: 'bg-amber-500', classes: 'border-amber-200 bg-amber-50 text-amber-800', selected: 'ring-2 ring-amber-500' },
  { id: 'not_interested', label: 'Pas intéressé', dot: 'bg-red-600', classes: 'border-red-200 bg-red-50 text-red-800', selected: 'ring-2 ring-red-600' },
  { id: 'no_answer', label: 'Pas de réponse', dot: 'bg-[#64748B]', classes: 'border-[#E2E8F0] bg-slate-100 text-[#475569]', selected: 'ring-2 ring-[#64748B]' },
];

const OUTCOME_LABEL: Record<string, string> = {
  interested: 'Intéressé',
  callback: 'Rappeler plus tard',
  not_interested: 'Pas intéressé',
  no_answer: 'Pas de réponse',
  machine_available: 'Machine disponible',
};

function callbackDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

export const CompanyDetail: React.FC<{
  company: Company;
  opportunities?: Opportunity[];
  onClose: () => void;
  onEdit: (company: Company) => void;
  onDelete: (company: Company) => void;
  onRefresh: () => Promise<void>;
  onExpandLogo: (company: Company, src: string) => void;
}> = ({ company, opportunities = [], onClose, onEdit, onDelete, onRefresh, onExpandLogo }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState('');
  const [callbackAt, setCallbackAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAllFleet, setShowAllFleet] = useState(false);
  const [showScore, setShowScore] = useState(false);

  const hours = openingHoursLabel(company.opening_hours);
  const score = prospectScore(company, opportunities);
  const tel = telHref(company.phone);
  const fleet = company.fleet || [];
  const visibleFleet = showAllFleet ? fleet : fleet.slice(0, 4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const save = async () => {
    if (!outcome) return;
    setSaving(true);
    try {
      await fetch(`/api/companies/${company.id}/call-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outcome,
          note: note || null,
          callback_at: outcome === 'callback' ? callbackAt : null,
        }),
      });
      setOutcome(null);
      setNote('');
      setCallbackAt(null);
      setSaved(true);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const copyPhone = async () => {
    if (!company.phone) return;
    try {
      await navigator.clipboard.writeText(company.phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  const rowClass = 'flex min-h-12 items-center gap-3 border-b border-[#E2E8F0] py-2.5 text-[15px] text-[#0F172A]';

  return (
    <div role="dialog" aria-modal="true" aria-label={`Fiche entreprise ${company.name}`} className="fixed inset-0 z-50 overflow-y-auto bg-[#F8FAFC]">
      <div className="mx-auto min-h-full w-full max-w-3xl bg-white pb-24 shadow-sm md:pb-10">
        <div className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-[#E2E8F0] bg-white px-4">
          <button type="button" onClick={onClose} className="flex h-11 items-center gap-1.5 rounded-[10px] pr-2 text-[15px] font-medium text-[#475569] hover:bg-[#F8FAFC]">
            <ArrowLeft className="h-5 w-5" strokeWidth={1.75} /> Entreprises
          </button>
          <h2 className="text-[17px] font-semibold text-[#0F172A]">Fiche entreprise</h2>
          <div className="relative">
            <button
              type="button"
              aria-label="Actions sur l’entreprise"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
              className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[#475569] hover:bg-[#F8FAFC]"
            >
              <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-12 z-20 w-48 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg">
                <button type="button" onClick={() => { setMenuOpen(false); onEdit({ ...company }); }} className="flex h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]">
                  <Pencil className="h-4 w-4" strokeWidth={1.75} /> Modifier
                </button>
                <button type="button" onClick={() => { setMenuOpen(false); onDelete(company); }} className="flex h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm font-medium text-red-700 hover:bg-red-50">
                  <Trash2 className="h-4 w-4" strokeWidth={1.75} /> Supprimer
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="px-4 pt-4 sm:px-6">
          <div className="flex items-start gap-3">
            <CompanyLogo company={company} size={56} onExpand={onExpandLogo} />
            <div className="min-w-0">
              <h1 className="text-[22px] font-bold leading-tight text-[#0F172A]">{company.name}</h1>
              <p className="mt-1 text-[13px] font-medium text-[#475569]">{companyMeta(company)}</p>
              {hours && <p className="mt-0.5 text-[13px] font-medium text-[#475569]">{hours}</p>}
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            {tel ? (
              <a href={tel} className="flex h-12 flex-[1.4] items-center justify-center gap-2 rounded-[10px] bg-[#15803D] px-3 text-[15px] font-semibold tabular-nums text-white">
                <Phone className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">Appeler {company.phone}</span>
              </a>
            ) : (
              <span className="flex h-12 flex-[1.4] items-center justify-center rounded-[10px] bg-slate-100 px-3 text-[15px] font-semibold text-[#94A3B8]">
                Pas de téléphone
              </span>
            )}
            <a href={getCompanyMapsUrl(company)} target="_blank" rel="noreferrer" className="flex h-12 flex-1 items-center justify-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-[15px] font-semibold text-[#0F172A]">
              <Navigation className="h-5 w-5 shrink-0" strokeWidth={1.75} /> Itinéraire
            </a>
          </div>

          <section aria-label="Après l’appel" className="mt-5 rounded-xl bg-[#F8FAFC] p-4">
            <h3 className="text-[17px] font-semibold text-[#0F172A]">Après l’appel</h3>
            <p className="mt-0.5 text-[13px] font-medium text-[#94A3B8]">Enregistrer le résultat de l’appel</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {OUTCOMES.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={outcome === o.id}
                  onClick={() => { setOutcome(o.id); setSaved(false); }}
                  className={`flex h-12 items-center justify-center gap-2 rounded-xl border px-2 text-sm font-semibold ${o.classes} ${outcome === o.id ? o.selected : ''}`}
                >
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${o.dot}`} />
                  {o.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={outcome === 'machine_available'}
              onClick={() => { setOutcome('machine_available'); setSaved(false); }}
              className={`mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-orange-200 bg-orange-50 text-sm font-semibold text-[#9A3412] ${outcome === 'machine_available' ? 'ring-2 ring-[#EA580C]' : ''}`}
            >
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#EA580C]" />
              Machine disponible
            </button>

            {outcome === 'callback' && (
              <div className="mt-3 flex flex-wrap gap-2">
                {[{ label: 'Demain', days: 1 }, { label: 'Dans 3 j', days: 3 }, { label: 'Semaine pro', days: 7 }].map((chip) => {
                  const value = callbackDate(chip.days);
                  const isSelected = callbackAt !== null && new Date(callbackAt).toDateString() === new Date(value).toDateString();
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setCallbackAt(value)}
                      className={`h-10 rounded-[10px] border px-3 text-sm font-semibold ${isSelected ? 'border-[#EA580C] bg-[#EA580C] text-white' : 'border-[#E2E8F0] bg-white text-[#475569]'}`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
                {callbackAt && (
                  <span className="flex items-center text-[13px] font-medium tabular-nums text-[#475569]">
                    Rappel le {new Date(callbackAt).toLocaleDateString('fr-CH', { weekday: 'short', day: 'numeric', month: 'short' })} à 09h00
                  </span>
                )}
              </div>
            )}

            {outcome && (
              <div className="mt-3 space-y-2">
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Note (ex. pelle dispo en mars)"
                  aria-label="Note d’appel"
                  className="h-11 w-full min-w-0 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-base text-[#0F172A]"
                />
                <button
                  type="button"
                  disabled={saving || (outcome === 'callback' && !callbackAt)}
                  onClick={() => void save()}
                  className="flex h-11 w-full items-center justify-center rounded-[10px] bg-[#EA580C] text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving ? 'Enregistrement…' : 'Enregistrer l’appel'}
                </button>
              </div>
            )}
            {saved && (
              <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-[#15803D]">
                <Check className="h-4 w-4" strokeWidth={1.75} /> Appel enregistré
              </p>
            )}
            {(company.call_logs || []).slice(0, 3).map((l) => (
              <p key={l.id} className="mt-2 text-[13px] font-medium tabular-nums text-[#94A3B8]">
                {new Date(l.called_at).toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' })} · {OUTCOME_LABEL[l.outcome] || l.outcome}
                {l.note ? ` — ${l.note}` : ''}
                {l.callback_at ? ` · rappel ${new Date(l.callback_at).toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' })}` : ''}
              </p>
            ))}
          </section>

          <section aria-label="Coordonnées et contacts" className="mt-6">
            <h3 className="text-[17px] font-semibold text-[#475569]">Coordonnées &amp; Contacts</h3>
            <div className="mt-1">
              {company.phone && (
                <div className={rowClass}>
                  <Phone className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate tabular-nums">{company.phone}</span>
                  <button type="button" onClick={() => void copyPhone()} aria-label="Copier le numéro" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[#475569] hover:bg-[#F8FAFC]">
                    {copied ? <Check className="h-5 w-5 text-[#15803D]" strokeWidth={1.75} /> : <Copy className="h-5 w-5" strokeWidth={1.75} />}
                  </button>
                </div>
              )}
              {company.email && (
                <div className={rowClass}>
                  <Mail className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <a href={`mailto:${company.email}`} className="min-w-0 truncate hover:underline">{company.email}</a>
                  {company.verified_email !== false && (
                    <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-[#15803D]">Vérifié</span>
                  )}
                </div>
              )}
              {company.website && (
                <div className={rowClass}>
                  <Globe className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <a
                    href={company.website.startsWith('http') ? company.website : `https://${company.website}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 truncate hover:underline"
                  >
                    {company.website.replace(/^https?:\/\//, '')}
                  </a>
                </div>
              )}
              {getCompanyAddressLine(company) && (
                <div className={rowClass}>
                  <MapPin className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <a href={getCompanyMapsUrl(company)} target="_blank" rel="noreferrer" className="min-w-0 hover:underline">
                    {getCompanyAddressLine(company)}
                  </a>
                </div>
              )}
              {company.contact_person && !(company.contacts || []).length && (
                <div className={rowClass}>
                  <UserRound className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <span className="min-w-0 truncate font-semibold">{company.contact_person}</span>
                </div>
              )}
              {(company.contacts || []).map((c, i) => (
                <div key={i} className={rowClass}>
                  <UserRound className="h-5 w-5 shrink-0 text-[#475569]" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-semibold">{c.name}</span>
                    {c.role ? <span className="text-[#475569]"> · {c.role}</span> : null}
                    {c.email ? (
                      <>
                        {' · '}
                        <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a>
                      </>
                    ) : null}
                    {c.evidence_url ? (
                      <>
                        {' · '}
                        <a href={c.evidence_url} target="_blank" rel="noreferrer" className="text-[13px] text-[#94A3B8] underline">source</a>
                      </>
                    ) : null}
                  </span>
                  {telHref(c.phone) && (
                    <a href={telHref(c.phone)!} aria-label={`Appeler ${c.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-emerald-50 text-emerald-700">
                      <Phone className="h-5 w-5" strokeWidth={1.75} />
                    </a>
                  )}
                </div>
              ))}
            </div>
            {company.notes && <p className="mt-3 text-sm leading-6 text-[#475569]">{company.notes}</p>}
            {company.stock_status === 'no_stock_temporarily' && (
              <p className="mt-2 text-[13px] font-medium text-[#475569]">Pas de stock, pause de 30 jours</p>
            )}
          </section>

          {fleet.length > 0 && (
            <section aria-label="Parc machines" className="mt-6">
              <h3 className="text-[17px] font-semibold text-[#475569]">Parc machines ({fleet.length})</h3>
              <p className="mt-0.5 text-[13px] font-medium text-[#94A3B8]">Vu sur leur site — pas une confirmation de propriété ni de vente.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {visibleFleet.map((f, i) => (
                  <a
                    key={i}
                    href={f.source_url || '#'}
                    target="_blank"
                    rel="noreferrer"
                    title={f.evidence || 'Source'}
                    className="flex h-10 items-center rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-[#0F172A] hover:underline"
                  >
                    {f.brand}{f.model ? ` ${f.model}` : ''}{f.category ? ` · ${f.category}` : ''}
                  </a>
                ))}
                {fleet.length > 4 && (
                  <button type="button" onClick={() => setShowAllFleet(!showAllFleet)} className="h-10 rounded-[10px] bg-[#F8FAFC] px-3 text-sm font-semibold text-[#475569]">
                    {showAllFleet ? 'Moins' : `+${fleet.length - 4}`}
                  </button>
                )}
              </div>
            </section>
          )}

          {(company.gallery || []).length > 0 && (
            <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
              {company.gallery!.slice(0, 6).map((g, i) => (
                <a key={i} href={g.source_url || g.url} target="_blank" rel="noreferrer" className="shrink-0">
                  <img src={g.url} alt={g.alt || `Machine ${company.name}`} loading="lazy" referrerPolicy="no-referrer" className="h-24 w-36 rounded-xl object-cover" />
                </a>
              ))}
            </div>
          )}

          <section aria-label="Pertinence" className="mt-6 border-t border-[#E2E8F0] pt-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] text-[#475569]">
                Pertinence :{' '}
                <span className="font-bold tabular-nums text-[#0F172A]">
                  {score.reasons.length ? `${score.score} / 100` : '— / 100'}
                </span>
              </p>
              <button
                type="button"
                aria-expanded={showScore}
                onClick={() => setShowScore(!showScore)}
                className="h-11 rounded-[10px] px-2 text-sm font-medium text-[#475569] hover:bg-[#F8FAFC]"
              >
                Détails du score
              </button>
            </div>
            <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-[#15803D]" style={{ width: `${score.reasons.length ? score.score : 0}%` }} />
            </div>
            {showScore && (
              score.reasons.length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {score.reasons.map((r, i) => (
                    <li key={i} className="flex items-center justify-between text-sm text-[#475569]">
                      <span>{r.label}</span>
                      <span className="font-semibold tabular-nums text-[#0F172A]">{r.points > 0 ? `+${r.points}` : r.points}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-[#475569]">Score inconnu — pas encore de données (parc machines, téléphone, signal de vente).</p>
              )
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
