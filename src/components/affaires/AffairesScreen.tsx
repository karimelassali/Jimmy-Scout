import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Flame, TrendingUp } from 'lucide-react';
import type { MarketListing, Opportunity } from '@/packages/types/src/database.ts';
import { marketComparison, profitCalculation } from '@/packages/types/src/enrichment.ts';
import type { InboundLead } from '@/packages/types/src/lead.ts';

const SIGNAL_FR: Record<string, string> = { for_sale: '🔴 À vendre', liquidation: '🔴 Liquidation', auction: '🔴 Enchères', fleet_renewal: '🟠 Renouvellement du parc', new_delivery: '🟠 Nouvelle machine livrée' };
export const AffairesScreen: React.FC<{ leads: InboundLead[]; onRefresh: () => Promise<void> }> = ({ leads, onRefresh }) => {
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [listings, setListings] = useState<MarketListing[]>([]);
  const [calc, setCalc] = useState({ purchase_chf: 0, transport_chf: 0, repairs_chf: 0, export_chf: 0, resale_chf: 0 });
  const [leadId, setLeadId] = useState('');
  const [brand, setBrand] = useState(''); const [model, setModel] = useState('');
  const [newListing, setNewListing] = useState({ brand: '', model: '', asking_price_chf: 0, year: '', hours: '', location: '' });
  const load = async () => {
    const [a, b] = await Promise.all([fetch('/api/opportunities'), fetch('/api/market-listings')]);
    if (a.ok) setOpps(await a.json()); if (b.ok) setListings(await b.json());
  };
  useEffect(() => { void load(); }, []);
  const result = useMemo(() => profitCalculation(calc), [calc]);
  const comparison = useMemo(() => (brand ? marketComparison(listings, brand, model || null) : null), [listings, brand, model]);
  const setStatus = async (id: string, status: string) => {
    await fetch(`/api/opportunities/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    await load();
  };
  const saveCalc = async () => {
    if (!leadId) return;
    await fetch(`/api/leads/${leadId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profit_calculation: calc }) });
    await onRefresh();
  };
  const addListing = async () => {
    await fetch('/api/market-listings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newListing) });
    setNewListing({ brand: '', model: '', asking_price_chf: 0, year: '', hours: '', location: '' }); await load();
  };
  const num = (label: string, key: keyof typeof calc) => (
    <label className="text-xs font-medium text-slate-500">{label}
      <input type="number" min="0" value={calc[key] || ''} onChange={(e) => setCalc({ ...calc, [key]: Number(e.target.value) })}
        className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-200 px-3 text-sm text-slate-900" />
    </label>
  );
  return (
    <div className="space-y-6 pb-24 pt-2 md:pb-12">
      <h1 className="font-heading text-3xl font-medium text-[#0B2240]">💰 Affaires</h1>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-[#0B2240]"><Flame className="h-5 w-5 text-[#FF6B00]" /> Radar des occasions ({opps.filter((o) => o.status === 'new').length} nouvelles)</h2>
        {opps.length === 0 && <p className="mt-2 text-sm text-slate-500">Aucun signal de vente détecté pour l’instant. Jimmy surveille les pages « occasions / vente » des entreprises connues.</p>}
        <ul className="mt-3 divide-y divide-slate-100">
          {opps.map((o) => (
            <li key={o.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-bold text-[#0B2240]">🚜 {o.machine} <span className="text-xs font-semibold text-slate-500">{SIGNAL_FR[o.signal] || o.signal}</span></p>
                <p className="text-sm text-slate-500">{o.company_name}{o.canton ? ` · ${o.canton}` : ''} · détecté le {new Date(o.detected_at).toLocaleDateString('fr-CH')}{o.price_raw ? ` · 💰 ${o.price_raw}` : ''}</p>
                <a href={o.source_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-[#FF6B00] underline">Voir l’annonce</a>
              </div>
              <div className="flex gap-1.5">
                {['seen', 'contacted', 'dismissed'].map((st) => (
                  <button key={st} onClick={() => void setStatus(o.id, st)} className={`rounded-full px-2.5 py-1.5 text-xs font-semibold ${o.status === st ? 'bg-[#0B2240] text-white' : 'bg-slate-100 text-slate-700'}`}>
                    {st === 'seen' ? 'Vu' : st === 'contacted' ? 'Contacté' : 'Ignorer'}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-[#0B2240]"><Calculator className="h-5 w-5 text-[#FF6B00]" /> Calculateur de profit</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {num('Prix d’achat CHF', 'purchase_chf')}{num('Transport CHF', 'transport_chf')}{num('Réparations CHF', 'repairs_chf')}{num('Export CHF', 'export_chf')}{num('Revente CHF', 'resale_chf')}
        </div>
        <p className={`mt-3 text-lg font-bold ${result.net_profit_chf >= 0 ? 'text-[#178A5B]' : 'text-red-600'}`}>
          Profit net : {result.net_profit_chf.toLocaleString('fr-CH')} CHF{result.margin_percent !== null ? ` · marge ${result.margin_percent}%` : ''}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <select value={leadId} onChange={(e) => setLeadId(e.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 px-2 text-sm">
            <option value="">Attacher à un dossier…</option>
            {leads.map((l) => <option key={l.id} value={l.id}>{l.company_name || l.sender_email}</option>)}
          </select>
          <button onClick={() => void saveCalc()} disabled={!leadId} className="h-10 rounded-full bg-[#FF6B00] px-4 text-sm font-bold text-white disabled:opacity-50">Enregistrer</button>
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-[#0B2240]"><TrendingUp className="h-5 w-5 text-[#FF6B00]" /> Prix du marché (annonces)</h2>
        <p className="text-xs text-slate-400">Prix demandés dans les annonces — pas des prix de vente réels.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Marque (ex. Kubota)" className="h-10 min-w-0 rounded-lg border border-slate-200 px-3 text-sm" />
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Modèle (ex. KX057)" className="h-10 min-w-0 rounded-lg border border-slate-200 px-3 text-sm" />
        </div>
        {comparison && (comparison.count
          ? <p className="mt-2 text-sm">Médiane <b>{comparison.median_chf?.toLocaleString('fr-CH')} CHF</b> · {comparison.low_chf?.toLocaleString('fr-CH')}–{comparison.high_chf?.toLocaleString('fr-CH')} CHF · {comparison.count} annonce(s)</p>
          : <p className="mt-2 text-sm text-slate-500">Aucune annonce comparable enregistrée.</p>)}
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-6">
          {(['brand', 'model', 'asking_price_chf', 'year', 'hours', 'location'] as const).map((k) => (
            <input key={k} value={(newListing as any)[k]} onChange={(e) => setNewListing({ ...newListing, [k]: e.target.value })}
              placeholder={{ brand: 'Marque', model: 'Modèle', asking_price_chf: 'Prix CHF', year: 'Année', hours: 'Heures', location: 'Lieu' }[k]}
              className="h-10 min-w-0 rounded-lg border border-slate-200 px-2 text-sm" />
          ))}
        </div>
        <button onClick={() => void addListing()} className="mt-2 h-10 rounded-full bg-[#0B2240] px-4 text-sm font-bold text-white">Ajouter l’annonce</button>
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {listings.slice(0, 20).map((l) => (
            <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{l.brand} {l.model}{l.year ? ` · ${l.year}` : ''}{l.hours ? ` · ${l.hours} h` : ''}{l.location ? ` · ${l.location}` : ''}</span>
              <b>{l.asking_price_chf.toLocaleString('fr-CH')} CHF</b>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
