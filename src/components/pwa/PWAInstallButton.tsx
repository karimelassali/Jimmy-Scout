import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import { Download, Share2, X, Smartphone, Monitor, CheckCircle2 } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowModal(true);
      }
    } else {
      setShowModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        title="Installer JimiScout sur votre téléphone ou ordinateur"
        className="h-9 px-3 rounded-lg border border-slate-200/90 bg-white hover:bg-orange-50/50 hover:border-orange-200 text-[#0F172A] text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
      >
        <Download className="w-3.5 h-3.5 text-[#EA580C]" />
        <span className="hidden sm:inline">Installer</span>
      </button>

      {/* Rendered in a portal at document.body: the button lives inside the
          sticky header, which has backdrop-blur — and backdrop-filter makes
          an ancestor the containing block for `fixed` descendants, so the
          overlay used to be squeezed into the header's box and its top was
          clipped off the viewport (follow-up 12 Nov 2026). In the portal,
          `fixed inset-0` is relative to the viewport. The panel itself
          keeps max-h 85vh + its own scroll for short screens. */}
      {showModal &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 sm:p-7 shadow-2xl border border-slate-200 text-[#0F172A] space-y-5 my-auto">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3.5">
                <img
                  src="/assets/jimiscout-logo.png"
                  alt="Icône de JimiScout"
                  className="w-14 h-14 rounded-2xl object-contain bg-slate-50 border border-slate-200 p-1.5 shrink-0"
                />
                <div>
                  <h3 className="font-heading font-bold text-lg text-[#0F172A]">
                    Installer l’application JimiScout
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ajoutez JimiScout à votre écran d’accueil pour l’ouvrir rapidement.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-[10px] bg-slate-100 flex items-center justify-center text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInstallable ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-orange-50/60 border border-orange-200/80 text-xs text-slate-700 space-y-1.5">
                  <div className="font-bold text-[#0F172A] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#EA580C]" />
                    <span>Prêt à installer</span>
                  </div>
                  <p>
                    Cliquez ci-dessous pour installer JimiScout avec son icône.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await install();
                    setShowModal(false);
                  }}
                  className="w-full h-11 rounded-[10px] bg-[#EA580C] hover:bg-[#C2410C] text-white font-heading font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Installer JimiScout</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <p className="rounded-2xl bg-orange-50/60 border border-orange-200/80 p-3 text-slate-700 leading-relaxed">
                  Sur cet appareil, le bouton « Installer » n’installe pas
                  l’application directement : il ouvre ces instructions.
                  L’installation se fait depuis votre navigateur, en suivant
                  les étapes ci-dessous.
                </p>
                {isIOS ? (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                    <div className="font-bold text-sm text-[#0F172A] flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-[#EA580C]" />
                      <span>Installer sur iPhone ou iPad avec Safari</span>
                    </div>
                    <ol className="space-y-2 text-slate-600 list-decimal pl-4">
                      <li>
                        Touchez le bouton <Share2 className="w-3.5 h-3.5 inline text-[#EA580C] mx-0.5" /> <strong>Partager</strong> en bas de Safari.
                      </li>
                      <li>
                        Descendez puis touchez <strong>Sur l’écran d’accueil</strong>.
                      </li>
                      <li>
                        Touchez <strong>Ajouter</strong> en haut de l’écran.
                      </li>
                    </ol>
                  </div>
                ) : (
                  <>
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                      <div className="font-bold text-sm text-[#0F172A] flex items-center gap-2">
                        <Monitor className="w-4 h-4 text-[#EA580C]" />
                        <span>Sur ordinateur avec Chrome ou Edge</span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">
                        Cliquez sur l’icône <strong>Installer</strong> à droite de la barre d’adresse, puis sur <strong>Installer</strong>.
                      </p>
                    </div>

                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                      <div className="font-bold text-sm text-[#0F172A] flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-[#EA580C]" />
                        <span>Sur téléphone Android ou iPhone</span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">
                        Ouvrez le menu du navigateur puis touchez <strong>Ajouter à l’écran d’accueil</strong> ou <strong>Installer l’application</strong>.
                      </p>
                    </div>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="w-full h-11 rounded-[10px] bg-[#0F172A] hover:bg-[#1E293B] text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  Compris
                </button>
              </div>
            )}
          </div>
          </div>,
          document.body
        )}
    </>
  );
};
