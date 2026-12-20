import React, { useEffect, useMemo, useState } from 'react';
import { Radar } from 'lucide-react';
import type { Company, DealStatus, MarketListing, Opportunity } from '@/packages/types/src/database.ts';
import { marketComparison, profitCalculation } from '@/packages/types/src/enrichment.ts';
import type { InboundLead } from '@/packages/types/src/lead.ts';
import { LeadsScreen } from '../leads/LeadsScreen.tsx';

const SIGNAL_FR: Record<string, { label: string; dot: string }> = {
  for_sale: { label: 'À vendre', dot: 'bg-red-600' },
  liquidation: { label: 'Liquidation', dot: 'bg-red-600' },
  auction: { label: 'Enchères', dot: 'bg-red-600' },
  fleet_renewal: { label: 'Renouvellement du parc', dot: 'bg-[#EA580C]' },
  new_delivery: { label: 'Nouvelle machine livrée', dot: 'bg-[#EA580C]' },
};

type Segment = 'dossiers' | 'radar' | 'calculatrice';

interface AffairesScreenProps {
  leads: InboundLead[];
  companies: Company[];
  onRefresh: () => Promise<void>;
  initialLeadId?: string | null;
  onClearFocusedLead?: () => void;
  onUpdateLeadStatus: (leadId: string, status: DealStatus) => Promise<void>;
  onDeleteLead: (leadId: string) => Promise<void>;
  openInboundModalInitially?: boolean;
  onInboundModalClose?: () => void;
}

export const AffairesScreen: React.FC<AffairesScreenProps> = ({
  leads,
  companies,
  onRefresh,
  initialLeadId,
  onClearFocusedLead,
  onUpdateLeadStatus,
  onDeleteLead,
  openInboundModalInitially,
  onInboundModalClose,
}) => {
  const [segment, setSegment] = useState<Segment>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('segment');
      if (param === 'radar' || param === 'calculatrice' || param === 'dossiers') return param;
      if (new URLSearchParams(window.location.search).get('leadId')) return 'dossiers';
    }
    return 'dossiers';
  });
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [listings, setListings] = useState<MarketListing[]>([]);
  const [calc, setCalc] = useState({ purchase_chf: 0, transport_chf: 0, repairs_chf: 0, export_chf: 0, resale_chf: 0 });
  const [leadId, setLeadId] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [newListing, setNewListing] = useState({ brand: '', model: '', asking_price_chf: 0, year: '', hours: '', location: '' });
  const [calcSaved, setCalcSaved] = useState(false);

  const load = async () => {
    const [a, b] = await Promise.all([fetch('/api/opportunities'), fetch('/api/market-listings')]);
    if (a.ok) setOpps(await a.json());
    if (b.ok) setListings(await b.json());
  };
  useEffect(() => { void load(); }, []);

  const result = useMemo(() => profitCalculation(calc), [calc]);
  const comparison = useMemo(
    () => (brand ? marketComparison(listings, brand, model || null) : null),
    [listings, brand, model]
  );
  const activeLeads = leads.filter((l) => l.lead_status !== 'deleted' && !(l as any).is_deleted);
  const newOpps = opps.filter((o) => o.status === 'new').length;

  const setStatus = async (id: string, status: string) => {
    await fetch(`/api/opportunities/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    await load();
  };
  const saveCalc = async () => {
    if (!leadId) return;
    await fetch(`/api/leads/${leadId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profit_calculation: calc }),
    });
    setCalcSaved(true);
    await onRefresh();
  };
  const addListing = async () => {
    await fetch('/api/market-listings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newListing),
    });
    setNewListing({ brand: '', model: '', asking_price_chf: 0, year: '', hours: '', location: '' });
    await load();
  };

  const num = (label: string, key: keyof typeof calc, span = false) => (
    <label className={`text-[13px] font-medium text-[#475569] ${span ? 'col-span-2' : ''}`}>
      {label}
      <span className="relative mt-1 block">
        <input
          type="text"
          inputMode="decimal"
          value={calc[key] || ''}
          onChange={(e) => {
            setCalcSaved(false);
            setCalc({ ...calc, [key]: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 });
          }}
          placeholder="0"
          className="h-11 w-full min-w-0 rounded-[10px] border border-[#E2E8F0] bg-white px-3 pr-12 text-base tabular-nums text-[#0F172A]"
        />
        <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] font-medium text-[#94A3B8]">
          CHF
        </span>
      </span>
    </label>
  );

  const segments: Array<{ id: Segment; label: string }> = [
    { id: 'dossiers', label: `Dossiers (${activeLeads.length})` },
    { id: 'radar', label: `Radar (${newOpps})` },
    { id: 'calculatrice', label: 'Calculatrice' },
  ];

  return (
    <div className="space-y-4 pb-24 pt-1 md:pb-12">
      <h1 className="text-[22px] font-bold leading-tight text-[#0F172A]">Affaires</h1>

      <div role="tablist" aria-label="Sections Affaires" className="grid h-10 grid-cols-3 rounded-[10px] bg-slate-100 p-1">
        {segments.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={segment === s.id}
            onClick={() => setSegment(s.id)}
            className={`rounded-lg text-[13px] font-semibold tabular-nums ${
              segment === s.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {segment === 'dossiers' && (
        <LeadsScreen
          embedded
          leads={leads}
          companies={companies}
          initialLeadId={initialLeadId}
          onClearFocusedLead={onClearFocusedLead}
          onUpdateLeadStatus={onUpdateLeadStatus}
          onDeleteLead={onDeleteLead}
          onRefreshLeads={onRefresh}
          openInboundModalInitially={openInboundModalInitially}
          onInboundModalClose={onInboundModalClose}
        />
      )}

      {segment === 'radar' && (
        <section aria-label="Radar des occasions">
          {opps.length === 0 ? (
            <div className="flex h-11 items-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-[#475569]">
              <Radar className="h-4 w-4 shrink-0 text-[#15803D]" strokeWidth={1.75} />
              Radar actif · 0 nouvelle occasion
            </div>
          ) : (
            <ul className="-mx-4 divide-y divide-[#E2E8F0] border-y border-[#E2E8F0] bg-white sm:mx-0 sm:rounded-xl sm:border">
              {opps.map((o) => {
                const signal = SIGNAL_FR[o.signal] || { label: o.signal, dot: 'bg-[#94A3B8]' };
                return (
                  <li key={o.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 text-[15px] font-semibold text-[#0F172A]">{o.machine}</p>
                      <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-[#475569]">
                        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${signal.dot}`} />
                        {signal.label}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[13px] font-medium tabular-nums text-[#475569]">
                      {o.company_name}
                      {o.canton ? ` · ${o.canton}` : ''} · détecté le {new Date(o.detected_at).toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' })}
                      {o.price_raw ? ` · ${o.price_raw}` : ''}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <a href={o.source_url} target="_blank" rel="noreferrer" className="flex h-10 items-center rounded-[10px] px-2 text-sm font-semibold text-[#EA580C] underline">
                        Voir l’annonce
                      </a>
                      {(['seen', 'contacted', 'dismissed'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          aria-pressed={o.status === st}
                          onClick={() => void setStatus(o.id, st)}
                          className={`h-10 rounded-[10px] px-3 text-sm font-semibold ${
                            o.status === st ? 'bg-[#0F172A] text-white' : 'border border-[#E2E8F0] bg-white text-[#475569]'
                          }`}
                        >
                          {st === 'seen' ? 'Vu' : st === 'contacted' ? 'Contacté' : 'Ignorer'}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {segment === 'calculatrice' && (
        <div className="space-y-4">
          <section aria-label="Calculatrice de profit" className="rounded-xl border border-[#E2E8F0] bg-white p-4">
            <h2 className="text-[17px] font-semibold text-[#0F172A]">Calculatrice de profit</h2>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {num('Prix d’achat', 'purchase_chf')}
              {num('Transport', 'transport_chf')}
              {num('Réparations', 'repairs_chf')}
              {num('Export', 'export_chf')}
              <div className="col-span-2 border-t border-[#E2E8F0] pt-3">
                {num('Revente', 'resale_chf', true)}
              </div>
            </div>
            <div
              className={`mt-4 flex min-h-12 items-center justify-between gap-3 rounded-[10px] px-3 tabular-nums ${
                calc.resale_chf === 0 && result.net_profit_chf === 0
                  ? 'bg-slate-100 text-[#475569]'
                  : result.net_profit_chf >= 0
                    ? 'bg-emerald-50 text-[#15803D]'
                    : 'bg-red-50 text-red-700'
              }`}
            >
              <span className="text-sm font-semibold">Profit net</span>
              <span className="text-[17px] font-bold">
                {result.net_profit_chf.toLocaleString('fr-CH')} CHF
                {result.margin_percent !== null ? ` · ${result.margin_percent}%` : ''}
              </span>
            </div>
            <div className="mt-3 flex gap-2">
              <select
                value={leadId}
                onChange={(e) => { setLeadId(e.target.value); setCalcSaved(false); }}
                aria-label="Attacher à un dossier"
                className="h-11 min-w-0 flex-1 rounded-[10px] border border-[#E2E8F0] bg-white px-2 text-base text-[#0F172A]"
              >
                <option value="">Attacher à un dossier…</option>
                {activeLeads.map((l) => (
                  <option key={l.id} value={l.id}>{l.company_name || l.sender_email}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void saveCalc()}
                disabled={!leadId}
                className="h-11 shrink-0 rounded-[10px] bg-[#EA580C] px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {calcSaved ? 'Enregistré' : 'Enregistrer'}
              </button>
            </div>
          </section>

          <section aria-label="Prix du marché" className="rounded-xl border border-[#E2E8F0] bg-white p-4">
            <h2 className="text-[17px] font-semibold text-[#0F172A]">Prix du marché</h2>
            <p className="mt-0.5 text-[13px] font-medium text-[#94A3B8]">Prix demandés dans les annonces — pas des prix de vente réels.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Marque (ex. Kubota)" aria-label="Marque" className="h-11 min-w-0 rounded-[10px] border border-[#E2E8F0] px-3 text-base" />
              <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Modèle (ex. KX057)" aria-label="Modèle" className="h-11 min-w-0 rounded-[10px] border border-[#E2E8F0] px-3 text-base" />
            </div>
            {comparison && (comparison.count ? (
              <p className="mt-2 text-sm tabular-nums text-[#475569]">
                Médiane <b className="text-[#0F172A]">{comparison.median_chf?.toLocaleString('fr-CH')} CHF</b> · {comparison.low_chf?.toLocaleString('fr-CH')}–{comparison.high_chf?.toLocaleString('fr-CH')} CHF · {comparison.count} annonce(s)
              </p>
            ) : (
              <p className="mt-2 text-sm text-[#475569]">Aucune annonce comparable enregistrée.</p>
            ))}
            <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
              {(['brand', 'model', 'asking_price_chf', 'year', 'hours', 'location'] as const).map((k) => (
                <input
                  key={k}
                  value={(newListing as any)[k]}
                  onChange={(e) => setNewListing({ ...newListing, [k]: e.target.value })}
                  placeholder={{ brand: 'Marque', model: 'Modèle', asking_price_chf: 'Prix CHF', year: 'Année', hours: 'Heures', location: 'Lieu' }[k]}
                  aria-label={{ brand: 'Marque', model: 'Modèle', asking_price_chf: 'Prix CHF', year: 'Année', hours: 'Heures', location: 'Lieu' }[k]}
                  inputMode={k === 'asking_price_chf' || k === 'year' || k === 'hours' ? 'decimal' : undefined}
                  className="h-11 min-w-0 rounded-[10px] border border-[#E2E8F0] px-3 text-base"
                />
              ))}
            </div>
            <button type="button" onClick={() => void addListing()} className="mt-2 h-11 rounded-[10px] border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A]">
              Ajouter l’annonce
            </button>
            <ul className="mt-3 divide-y divide-[#E2E8F0] text-sm">
              {listings.slice(0, 20).map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2 tabular-nums">
                  <span className="text-[#475569]">{l.brand} {l.model}{l.year ? ` · ${l.year}` : ''}{l.hours ? ` · ${l.hours} h` : ''}{l.location ? ` · ${l.location}` : ''}</span>
                  <b className="text-[#0F172A]">{l.asking_price_chf.toLocaleString('fr-CH')} CHF</b>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
};
