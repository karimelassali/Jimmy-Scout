import React, { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import type { TabId } from '../navigation/BottomBar.tsx';
import {
  ArrowRight,
  Bell,
  Bot,
  Camera,
  CheckCircle2,
  FileText,
  Gauge,
  HelpCircle,
  Inbox,
  ListChecks,
  MailCheck,
  MapPin,
  Pause,
  Play,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react';

type AppTab = Exclude<TabId, 'guide'>;

interface GuideScreenProps {
  onNavigate: (tab: AppTab) => void;
}

interface ScreenshotProps {
  src: string;
  alt: string;
  onOpen: (src: string) => void;
  caption?: string;
}

const Screenshot: React.FC<ScreenshotProps> = ({ src, alt, onOpen, caption }) => (
  <button
    type="button"
    onClick={() => onOpen(src)}
    className="group relative w-full overflow-hidden rounded-3xl border border-slate-200 bg-white text-left shadow-sm"
    aria-label={`Agrandir : ${alt}`}
  >
    <img src={src} alt={alt} loading="lazy" className="block w-full h-auto" />
    <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-[10px] bg-[#0F172A]/90 px-3 py-1.5 text-xs font-semibold text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
      <ZoomIn className="h-3.5 w-3.5" /> Agrandir
    </span>
    {caption && (
      <span className="block px-4 py-2 text-xs text-slate-500">{caption}</span>
    )}
  </button>
);

const StepNumber: React.FC<{ number: number }> = ({ number }) => (
  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EA580C] font-mono text-sm font-bold text-white">
    {number}
  </span>
);

const SimplePoint: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4">
    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
    <div>
      <div className="font-bold text-[#0F172A]">{title}</div>
      <div className="mt-1 text-sm leading-6 text-slate-600">{children}</div>
    </div>
  </div>
);

export const GuideScreen: React.FC<GuideScreenProps> = ({ onNavigate }) => {
  const [largeImage, setLargeImage] = useState<string | null>(null);

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="pb-24 md:pb-12">
      <section className="relative overflow-hidden rounded-[32px] bg-[#0F172A] px-5 py-9 text-white [--color-text-primary:#FFFFFF] sm:px-10 sm:py-12">
        <div className="absolute -right-20 -top-24 h-64 w-64 rounded-[10px] bg-[#EA580C]/20 blur-3xl" />
        <div className="relative max-w-3xl">
          <div className="inline-flex items-center gap-2">
            <Badge label="Cours rapide · 10 minutes" variant="orange" />
          </div>
          <h1 className="mt-5 font-heading text-3xl font-bold tracking-tight text-white sm:text-5xl">
            Comprendre Jimmy, simplement
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-slate-200 sm:text-lg">
            Les captures ci-dessous sont des exemples : les chiffres, les noms et les dates peuvent différer de votre écran actuel. Lisez de haut en bas. À la fin, vous saurez quoi régler, quoi regarder et quand valider une action.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button
              label="Commencer le cours"
              variant="primary"
              size="lg"
              onClick={() => jumpTo('commencer')}
            />
            <button
              type="button"
              onClick={() => onNavigate('control')}
              className="h-10 px-5 rounded-[10px] border border-white/30 bg-white/10 hover:bg-white/20 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Aller à l’accueil
            </button>
          </div>
        </div>
      </section>

      <nav aria-label="Parties du guide" className="sticky top-20 z-20 mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-sm backdrop-blur-md">
        <div className="flex min-w-max gap-1">
          {[
            ['commencer', 'Le principe'],
            ['accueil', 'Accueil'],
            ['dossiers', 'Dossiers'],
            ['envoyes', 'Envoyés'],
            ['regions', 'Entreprises'],
            ['affaires', 'Affaires'],
            ['plus', 'Plus'],
            ['scanner', 'Scanner'],
            ['reglages', 'Réglages'],
            ['routine', 'Routine simple'],
          ].map(([id, label]) => (
            <button key={id} type="button" onClick={() => jumpTo(id)} className="rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]">
              {label}
            </button>
          ))}
        </div>
      </nav>

      <section id="commencer" className="scroll-mt-36 py-12">
        <div className="max-w-3xl">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-[#EA580C]">Le principe</div>
          <h2 className="mt-2 font-heading text-2xl font-bold text-[#0F172A] sm:text-3xl">Jimmy fait cinq choses</h2>
          <p className="mt-3 text-slate-600">Vous gardez toujours le contrôle. Jimmy prépare le travail, et vos réglages disent ce qu’il peut faire seul.</p>
        </div>
        <div className="mt-7 grid gap-3 md:grid-cols-5">
          {[
            ['Cherche', 'Il trouve des sociétés suisses.'],
            ['Écrit', 'Il envoie une demande simple.'],
            ['Écoute', 'Il vérifie les réponses.'],
            ['Classe', 'Il crée un dossier et un score.'],
            ['Aide', 'Il prépare la suite et la négociation.'],
          ].map(([title, text], index) => (
            <div key={title} className="rounded-2xl border border-slate-200 bg-white p-4">
              <StepNumber number={index + 1} />
              <div className="mt-4 font-bold text-[#0F172A]">{title}</div>
              <div className="mt-1 text-sm leading-5 text-slate-600">{text}</div>
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4"><Pause className="h-5 w-5 text-red-600" /><div className="mt-2 font-bold text-red-900">Arrêt</div><p className="mt-1 text-sm text-red-800">Jimmy ne fait pas cette action.</p></div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><HelpCircle className="h-5 w-5 text-amber-700" /><div className="mt-2 font-bold text-amber-950">Me demander</div><p className="mt-1 text-sm text-amber-900">Jimmy prépare. Vous cliquez sur « Valider ».</p></div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><Play className="h-5 w-5 text-emerald-700" /><div className="mt-2 font-bold text-emerald-950">Auto</div><p className="mt-1 text-sm text-emerald-900">Jimmy fait l’action selon vos règles.</p></div>
        </div>
        <div className="mt-4 flex gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
          <p><strong>Le grand bouton de l’accueil met Jimmy en pause.</strong> Les courriels, recherches et actions automatiques s’arrêtent. Seule exception : le résumé Telegram quotidien continue selon son réglage — « Auto » l’envoie, « Me demander » attend votre validation, « Arrêt » ne l’envoie pas.</p>
        </div>
      </section>

      <section id="accueil" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.4fr]">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[#EA580C]"><Gauge className="h-4 w-4" /> Écran 1</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Accueil : commander Jimmy</h2>
            <p className="mt-3 leading-7 text-slate-600">C’est votre tableau de bord. Commencez toujours ici.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Mettre Jimmy au travail">Démarre la recherche, les envois et les actions automatiques que vous avez autorisées.</SimplePoint>
              <SimplePoint title="Chercher maintenant">Lance une seule recherche de sociétés, même si Jimmy est en pause.</SimplePoint>
              <SimplePoint title="Envoyer 1 maintenant">Envoie la prochaine demande pendant les heures de travail suisses.</SimplePoint>
              <SimplePoint title="Vérifier les réponses">Regarde tout de suite la boîte mail. Jimmy la vérifie aussi automatiquement.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('control')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir l’accueil <ArrowRight className="h-4 w-4" /></button>
          </div>
          <Screenshot src="/assets/guide/live/accueil.png" alt="Exemple d'écran Accueil de JimiScout" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
        </div>
        <div className="mt-7 grid gap-3 md:grid-cols-4">
          <div className="rounded-2xl bg-slate-100 p-4"><Bell className="h-5 w-5 text-[#0F172A]" /><div className="mt-2 font-bold text-[#0F172A]">Cloche</div><p className="mt-1 text-sm text-slate-600">Ouvre les alertes et l’activité récente.</p></div>
          <div className="rounded-2xl bg-slate-100 p-4"><HelpCircle className="h-5 w-5 text-[#0F172A]" /><div className="mt-2 font-bold text-[#0F172A]">Aide</div><p className="mt-1 text-sm text-slate-600">Revient sur cette page.</p></div>
          <div className="rounded-2xl bg-slate-100 p-4"><FileText className="h-5 w-5 text-[#0F172A]" /><div className="mt-2 font-bold text-[#0F172A]">Installer</div><p className="mt-1 text-sm text-slate-600">Ajoute Jimmy comme une application.</p></div>
          <div className="rounded-2xl bg-slate-100 p-4"><Inbox className="h-5 w-5 text-[#0F172A]" /><div className="mt-2 font-bold text-[#0F172A]">Coller une réponse</div><p className="mt-1 text-sm text-slate-600">Crée un dossier depuis un texte reçu ailleurs.</p></div>
        </div>
      </section>

      <section id="dossiers" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[1.35fr_0.9fr]">
          <Screenshot src="/assets/guide/live/dossiers.png" alt="Exemple d'écran Dossiers de JimiScout" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-purple-700"><Inbox className="h-4 w-4" /> Écran 2</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Dossiers : étudier les offres</h2>
            <p className="mt-3 leading-7 text-slate-600">Une réponse utile devient un dossier. Jimmy place les informations importantes au même endroit.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Score de l’affaire">De 0 à 100. Un score élevé veut dire : informations utiles, prix intéressant et bon vendeur.</SimplePoint>
              <SimplePoint title="Prix estimé">Une fourchette prudente basée sur les dossiers comparables et l’âge de la machine.</SimplePoint>
              <SimplePoint title="Premier prix et prix maximum">Une aide pour négocier. Ce n’est pas un ordre d’achat.</SimplePoint>
              <SimplePoint title="À demander">La liste des informations manquantes : année, heures, série, état ou téléphone.</SimplePoint>
              <SimplePoint title="Étape">Changez le dossier : nouveau, visite, négociation, acheté, refusé ou fermé.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('leads')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Voir les dossiers <ArrowRight className="h-4 w-4" /></button>
          </div>
        </div>
      </section>

      <section id="envoyes" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.35fr]">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-blue-700"><MailCheck className="h-4 w-4" /> Écran 3</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Envoyés : vérifier les courriels</h2>
            <p className="mt-3 leading-7 text-slate-600">Cet écran garde la preuve de chaque message envoyé.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Accepté">Le serveur de messagerie a accepté le courriel.</SimplePoint>
              <SimplePoint title="Échec ou rebond">L’adresse ne fonctionne pas. Jimmy arrête les relances vers cette adresse.</SimplePoint>
              <SimplePoint title="Ouvrir un message">Cliquez sur une ligne pour lire le sujet, le texte, la société et la date.</SimplePoint>
              <SimplePoint title="Chercher et exporter">Utilisez les filtres ou téléchargez un fichier CSV.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('emails')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Voir les courriels <ArrowRight className="h-4 w-4" /></button>
          </div>
          <Screenshot src="/assets/guide/live/envoyes.png" alt="Exemple d'écran des courriels envoyés" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
        </div>
      </section>

      <section id="regions" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[1.35fr_0.9fr]">
          <Screenshot src="/assets/guide/live/regions.png" alt="Exemple d'écran Régions de JimiScout" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-700"><MapPin className="h-4 w-4" /> Écran 4</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Entreprises : qui appeler en premier</h2>
            <p className="mt-3 leading-7 text-slate-600">Chaque ligne montre le logo (touchez-le pour l'agrandir), le nom, la ville, le canton, la langue et le statut. La liste est triée par pertinence. Le bouton téléphone vert clair appelle en un toucher ; touchez la ligne pour ouvrir la fiche entreprise. Les filtres Toutes / Prêtes / À rappeler sont sous la recherche ; la carte, l'enrichissement et l'import/export CSV sont dans le menu en haut à droite.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Cantons actifs">Cliquez sur un canton pour l’ajouter ou le retirer.</SimplePoint>
              <SimplePoint title="Limite du jour">Le maximum total de courriels, relances comprises.</SimplePoint>
              <SimplePoint title="Sociétés prêtes">Adresse vérifiée, pas bloquée et pas contactée récemment.</SimplePoint>
              <SimplePoint title="Ajouter ou importer">Ajoutez une société à la main ou importez un fichier CSV.</SimplePoint>
              <SimplePoint title="Fiche entreprise">Touchez une ligne : grand bouton vert Appeler, Itinéraire, coordonnées, Parc machines (machines vues sur leur site, avec preuve), photos, décideur à demander, et « Pertinence » avec le détail du score. Modifier et Supprimer sont dans le menu en haut à droite de la fiche.</SimplePoint>
              <SimplePoint title="Après l'appel">Enregistrez le résultat en un toucher (intéressé, rappeler, pas intéressé, pas de réponse, machine disponible), une note et une date de rappel — le rappel apparaît sur Accueil.</SimplePoint>
              <SimplePoint title="Enrichir">Remplit téléphone, horaires et machines pour les sociétés incomplètes.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('targets')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir les entreprises <ArrowRight className="h-4 w-4" /></button>
          </div>
        </div>
      </section>


      <section id="affaires" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="max-w-3xl">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-[#EA580C]">Nouveau</div>
          <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Affaires : les machines à vendre</h2>
          <p className="mt-3 leading-7 text-slate-600">L'onglet Affaires a trois sections en haut : Dossiers, Radar et Calculatrice. Les prix du marché sont dans la Calculatrice.</p>
          <div className="mt-6 space-y-3">
            <SimplePoint title="Radar des occasions">Jimmy trouve des vendeurs, pas seulement des sociétés : machines à vendre (signal le plus chaud) ou renouvellement de parc. « Voir l'annonce » ouvre la preuve ; triez avec Vu, Contacté ou Ignorer.</SimplePoint>
            <SimplePoint title="Calculatrice">Prix d'achat + transport + réparations + export, comparés au prix de revente : profit net et marge avant d'acheter. Le calcul peut être attaché à un dossier.</SimplePoint>
            <SimplePoint title="Prix du marché">Médiane et fourchette des annonces comparables. Ce sont des prix demandés, pas des prix de vente réels.</SimplePoint>
            <SimplePoint title="Portail vendeur">Page publique FR/DE/IT « Proposez votre machine en 60 secondes », sans compte : un vendeur dépose sa machine, un dossier est créé et Mimo reçoit une alerte Telegram.</SimplePoint>
          </div>
          <button type="button" onClick={() => onNavigate('affaires')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir les affaires <ArrowRight className="h-4 w-4" /></button>
        </div>
      </section>

      <section id="plus" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="max-w-3xl">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-[#EA580C]">Nouvelle navigation</div>
          <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Plus : tout le reste, au même endroit</h2>
          <p className="mt-3 leading-7 text-slate-600">Il n'y a plus que 4 onglets en bas : Accueil, Entreprises, Affaires et Plus. Rien n'a été supprimé : Dossiers, Envoyés, Scanner, Zefix, Réglages, Guide et le portail vendeur vivent dans Plus, avec Coller une réponse, Tester l’alerte, Exporter CSV et l’installation de l’application.</p>
          <div className="mt-6 space-y-3">
            <SimplePoint title="Accueil">Bonjour Mimo, rappels du jour avec bouton Appeler, actions à valider (une seule étape par société), état de Jimmy, et deux interrupteurs séparés : Chasse Monty et Recherche interne. L'envoi automatique d'emails reste en pause tant que Karim ne le réactive pas.</SimplePoint>
            <SimplePoint title="Assistant Jimmy">Posez vos questions à Jimmy dans le chat : il connaît la nouvelle interface et vous dit où trouver chaque chose.</SimplePoint>
          </div>
          <button type="button" onClick={() => onNavigate('plus')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir Plus <ArrowRight className="h-4 w-4" /></button>
        </div>
      </section>

      <section id="scanner" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.35fr]">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-cyan-700"><Camera className="h-4 w-4" /> Écran 5</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Scanner : ajouter une carte</h2>
            <p className="mt-3 leading-7 text-slate-600">Utilisez une photo de carte de visite pour préparer une nouvelle société.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Prendre ou choisir une photo">Le texte de la carte est lu automatiquement.</SimplePoint>
              <SimplePoint title="Toujours vérifier">Corrigez le nom, le courriel, le téléphone et le canton avant d’enregistrer.</SimplePoint>
              <SimplePoint title="Pas de courriel inventé">Si la carte ne montre pas d’adresse, laissez le champ vide.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('scanner')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir le scanner <ArrowRight className="h-4 w-4" /></button>
          </div>
          <Screenshot src="/assets/guide/live/scanner.png" alt="Exemple d'écran Scanner de JimiScout" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
        </div>
      </section>

      <section id="reglages" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="grid items-start gap-8 lg:grid-cols-[1.35fr_0.9fr]">
          <Screenshot src="/assets/guide/live/reglages.png" alt="Exemple d'écran Réglages de JimiScout" caption="Exemple d'écran — les chiffres et les noms peuvent différer de votre écran actuel." onOpen={setLargeImage} />
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[#EA580C]"><Settings2 className="h-4 w-4" /> Écran 6</div>
            <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Réglages : décider ce que Jimmy peut faire</h2>
            <p className="mt-3 leading-7 text-slate-600">C’est ici que vous donnez les règles à Jimmy.</p>
            <div className="mt-6 space-y-3">
              <SimplePoint title="Votre profil">Le nom, le téléphone et l’adresse utilisés dans les courriels.</SimplePoint>
              <SimplePoint title="Machines recherchées">Les machines que vous voulez acheter.</SimplePoint>
              <SimplePoint title="Liberté de Jimmy">Choisissez Arrêt, Me demander ou Auto pour chaque travail.</SimplePoint>
              <SimplePoint title="Listes de recherche">Ajoutez des mots comme « CAT 320 » ou « camion Volvo ».</SimplePoint>
              <SimplePoint title="Ton et garanties">Choisissez le style du courriel et les conditions annoncées au vendeur.</SimplePoint>
              <SimplePoint title="Aperçu du courriel">Lisez le vrai texte en français, allemand et italien avant l’envoi.</SimplePoint>
            </div>
            <button type="button" onClick={() => onNavigate('persona')} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">Ouvrir les réglages <ArrowRight className="h-4 w-4" /></button>
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200 py-12">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-700"><ShieldCheck className="h-4 w-4" /> Règles de sécurité</div>
          <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Ce que Jimmy ne doit jamais oublier</h2>
        </div>
        <div className="mt-7 grid gap-3 md:grid-cols-2">
          <SimplePoint title="Heures suisses">Les courriels partent du lundi au vendredi, entre 08 h 30 et 17 h 00, heure de Zurich.</SimplePoint>
          <SimplePoint title="STOP">Si une personne demande l’arrêt, son adresse est bloquée.</SimplePoint>
          <SimplePoint title="Réponse reçue">Une vraie réponse annule toutes les relances encore prévues.</SimplePoint>
          <SimplePoint title="Rebond">Une adresse qui ne fonctionne pas n’est plus utilisée.</SimplePoint>
          <SimplePoint title="Pas de doublon rapide">Jimmy respecte le délai avant de recontacter une société.</SimplePoint>
          <SimplePoint title="Limite quotidienne">Les premiers messages et les relances partagent la même limite.</SimplePoint>
        </div>
      </section>

      <section id="routine" className="scroll-mt-36 border-t border-slate-200 py-12">
        <div className="rounded-[30px] border border-orange-200 bg-orange-50 p-6 sm:p-9">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[#9A3412]"><ListChecks className="h-4 w-4" /> Votre routine</div>
          <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Que faire chaque jour ?</h2>
          <div className="mt-7 grid gap-3 md:grid-cols-2">
            {[
              ['1', 'Ouvrez Accueil', 'Regardez si Jimmy est actif ou en pause.'],
              ['2', 'Ouvrez Affaires', 'Radar des occasions : les machines à vendre, puis les dossiers.'],
              ['2b', 'Ouvrez Entreprises', 'Triez par Meilleurs scores et appelez avec le bouton vert Appeler.'],
              ['3', 'Appelez le vendeur', 'Confirmez l’état, les heures, le prix et les documents.'],
              ['4', 'Changez l’étape', 'Notez visite, négociation, achat ou refus.'],
              ['5', 'Laissez une note', 'Écrivez la prochaine action et sa date.'],
            ].map(([number, title, text]) => (
              <div key={number} className="flex gap-3 rounded-2xl bg-white p-4 shadow-sm">
                <StepNumber number={Number(number)} />
                <div><div className="font-bold text-[#0F172A]">{title}</div><p className="mt-1 text-sm text-slate-600">{text}</p></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200 py-12">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-blue-700"><HelpCircle className="h-4 w-4" /> Questions simples</div>
          <h2 className="mt-3 font-heading text-3xl font-bold text-[#0F172A]">Questions fréquentes</h2>
        </div>
        <div className="mt-6 space-y-3">
          {[
            ['Est-ce que Jimmy peut envoyer sans moi ?', 'Oui, seulement si Jimmy travaille et si la fonction est sur « Auto ». En mode « Me demander », vous devez valider.'],
            ['Que veut dire « accepté » ?', 'Le serveur du destinataire a accepté le courriel. Cela ne veut pas encore dire que la personne l’a lu.'],
            ['Le prix estimé est-il garanti ?', 'Non. C’est une aide prudente. Vérifiez toujours la machine, les documents et le marché avant un achat.'],
            ['Pourquoi aucun courriel ne part ?', 'Jimmy peut être en pause, hors des heures suisses, à la limite du jour, ou sans société prête.'],
            ['Comment arrêter immédiatement ?', 'Sur Accueil, cliquez sur le grand bouton pour mettre Jimmy en pause.'],
          ].map(([question, answer]) => (
            <details key={question} className="group rounded-2xl border border-slate-200 bg-white p-4">
              <summary className="cursor-pointer list-none font-bold text-[#0F172A]">{question}</summary>
              <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="rounded-[30px] bg-[#0F172A] p-7 text-white [--color-text-primary:#FFFFFF] sm:p-10">
        <Bot className="h-8 w-8 text-orange-300" />
        <h2 className="mt-4 font-heading text-3xl font-bold text-white">Vous êtes prêt</h2>
        <p className="mt-3 max-w-2xl leading-7 text-slate-200">Commencez avec « Me demander » pour les courriels importants. Quand vous connaissez bien le travail de Jimmy, passez seulement les fonctions simples en « Auto ».</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button
            label="Aller à l’accueil"
            variant="primary"
            size="lg"
            onClick={() => onNavigate('control')}
          />
          <button
            type="button"
            onClick={() => onNavigate('persona')}
            className="h-10 rounded-[10px] border border-white/30 bg-white/10 hover:bg-white/20 px-5 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            Vérifier mes réglages
          </button>
        </div>
      </section>

      <Dialog
        isOpen={Boolean(largeImage)}
        onOpenChange={(open) => {
          if (!open) setLargeImage(null);
        }}
        width={1100}
      >
        <DialogHeader
          title="Capture agrandie de l’application"
          onOpenChange={(open) => {
            if (!open) setLargeImage(null);
          }}
        />
        <div className="p-4 bg-slate-950 flex items-center justify-center">
          {largeImage && (
            <img
              src={largeImage}
              alt="Capture agrandie de l’application"
              className="max-h-[80vh] max-w-full rounded-xl object-contain"
            />
          )}
        </div>
      </Dialog>
    </div>
  );
};
