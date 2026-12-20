import React, { useState } from 'react';

const T = {
  fr: { title: 'Proposez votre machine en 60 secondes', machine: 'Machine (marque + modèle)', hours: 'Heures de fonctionnement', price: 'Prix souhaité (CHF)', contact: 'Votre téléphone ou e-mail', company: 'Entreprise (optionnel)', photos: 'Liens photos (un par ligne, optionnel)', send: 'Envoyer', done: 'Merci ! Jimmy Export vous recontacte.', privacy: 'Vos données servent uniquement à traiter votre proposition. Aucun compte, aucun spam.', error: 'Machine et contact sont obligatoires.' },
  de: { title: 'Verkaufen Sie Ihre Maschine in 60 Sekunden', machine: 'Maschine (Marke + Modell)', hours: 'Betriebsstunden', price: 'Wunschpreis (CHF)', contact: 'Telefon oder E-Mail', company: 'Firma (optional)', photos: 'Foto-Links (einer pro Zeile, optional)', send: 'Senden', done: 'Danke! Jimmy Export meldet sich.', privacy: 'Ihre Daten dienen nur zur Bearbeitung Ihres Angebots. Kein Konto, kein Spam.', error: 'Maschine und Kontakt sind Pflicht.' },
  it: { title: 'Proponi la tua macchina in 60 secondi', machine: 'Macchina (marca + modello)', hours: 'Ore di funzionamento', price: 'Prezzo desiderato (CHF)', contact: 'Telefono o e-mail', company: 'Azienda (facoltativo)', photos: 'Link foto (uno per riga, facoltativo)', send: 'Invia', done: 'Grazie! Jimmy Export ti ricontatta.', privacy: 'I tuoi dati servono solo per la proposta. Nessun account, niente spam.', error: 'Macchina e contatto obbligatori.' },
} as const;
export const SellerPortalScreen: React.FC = () => {
  const [lang, setLang] = useState<keyof typeof T>('fr');
  const [form, setForm] = useState({ machine: '', hours: '', price: '', contact: '', company: '', photos: '', website_hp: '' });
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const t = T[lang];
  const submit = async () => {
    if (!form.machine.trim() || !form.contact.trim()) { setState('error'); return; }
    setState('sending');
    try {
      const res = await fetch('/api/seller-portal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, photo_urls: form.photos.split('\n').map((s) => s.trim()).filter(Boolean) }) });
      setState(res.ok ? 'done' : 'error');
    } catch { setState('error'); }
  };
  const field = (key: keyof typeof form, label: string, type = 'text') => (
    <label className="block text-sm font-medium text-slate-600">{label}
      <input type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 h-12 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-base text-slate-900" />
    </label>
  );
  if (state === 'done') return <div className="mx-auto max-w-md py-16 text-center"><p className="text-5xl">🚜</p><h1 className="mt-4 text-2xl font-bold text-[#0B2240]">{t.done}</h1></div>;
  return (
    <div className="mx-auto w-full max-w-md space-y-4 py-6">
      <div className="flex justify-center gap-2">
        {(Object.keys(T) as Array<keyof typeof T>).map((l) => (
          <button key={l} onClick={() => setLang(l)} className={`rounded-full px-3 py-1.5 text-sm font-bold uppercase ${lang === l ? 'bg-[#0B2240] text-white' : 'bg-slate-100 text-slate-600'}`}>{l}</button>
        ))}
      </div>
      <h1 className="text-center font-heading text-2xl font-bold text-[#0B2240]">🚜 {t.title}</h1>
      {field('machine', t.machine)}{field('hours', t.hours, 'number')}{field('price', t.price, 'number')}
      {field('contact', t.contact)}{field('company', t.company)}
      <label className="block text-sm font-medium text-slate-600">{t.photos}
        <textarea value={form.photos} onChange={(e) => setForm({ ...form, photos: e.target.value })} rows={2}
          className="mt-1 w-full min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-base text-slate-900" />
      </label>
      {/* Honeypot: humans never see/fill this. */}
      <input value={form.website_hp} onChange={(e) => setForm({ ...form, website_hp: e.target.value })} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      {state === 'error' && <p className="text-sm font-medium text-red-600">{t.error}</p>}
      <button onClick={() => void submit()} disabled={state === 'sending'} className="h-12 w-full rounded-full bg-[#FF6B00] text-base font-bold text-white disabled:opacity-50">
        {state === 'sending' ? '…' : t.send}
      </button>
      <p className="text-center text-xs text-slate-400">🔒 {t.privacy}</p>
    </div>
  );
};
