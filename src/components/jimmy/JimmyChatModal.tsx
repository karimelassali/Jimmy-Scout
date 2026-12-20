import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import {
  ChatComposer,
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
} from '@astryxdesign/core/Chat';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { TabId } from '../navigation/BottomBar.tsx';
import {
  JIMMY_MASCOT_SRC,
  JIMMY_MASCOT_ALT,
  type JimmyMascotState,
} from './jimmy-mascot.ts';

type Message = { role: 'user' | 'jimmy'; text: string };

// Pages Jimmy can suggest opening. Shown as a button under the reply —
// the chat never navigates away (and closes) on its own.
const NAVIGABLE_TABS: Record<string, { tab: TabId; label: string }> = {
  control: { tab: 'control', label: 'Accueil' },
  leads: { tab: 'leads', label: 'Dossiers' },
  emails: { tab: 'emails', label: 'Envoyés' },
  targets: { tab: 'targets', label: 'Entreprises' },
  affaires: { tab: 'affaires', label: 'Affaires' },
  plus: { tab: 'plus', label: 'Plus' },
  scanner: { tab: 'scanner', label: 'Scanner' },
  zefix: { tab: 'zefix', label: 'Zefix' },
  guide: { tab: 'guide', label: 'Guide' },
  portal: { tab: 'portal', label: 'Portail vendeur' },
  persona: { tab: 'persona', label: 'Réglages' },
};

export function JimmyChatModal({
  open,
  onClose,
  onNavigate,
  mascotState = 'waiting',
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: TabId) => void;
  mascotState?: JimmyMascotState;
}) {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'jimmy',
      text: 'Bonsoir, je suis Jimmy. Je connais la nouvelle interface : Accueil, Entreprises, Affaires et Plus. Demandez-moi où trouver les machines à vendre, qui appeler, ou comment enregistrer un appel.',
    },
  ]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  // Page suggested by the last reply, if any. Kept here (not followed
  // automatically) so the reply stays visible in the open chat.
  const [pendingNavigate, setPendingNavigate] = useState<TabId | null>(null);

  const submitMessage = async (rawInput: string) => {
    const input = rawInput.trim();
    if (!input || loading) return;
    setText('');
    setPendingNavigate(null);
    setMessages((p) => [...p, { role: 'user', text: input }]);
    setLoading(true);
    // The server fails over across 3 models (up to ~45s worst case when
    // two of them hang). Never spin forever: abort after 60s so the user
    // gets an answer instead of an endless "Jimmy vérifie le terrain…".
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 60_000);
    try {
      const r = await fetch('/api/jimmy/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: input }),
        signal: controller.signal,
      });
      const d = await r.json();
      // Show the reply in place. Do NOT call onNavigate here: the parent
      // closes the chat when navigating, so following the server's
      // `navigate` hint automatically hid the reply. Offer it as a button.
      const suggestion =
        typeof d.navigate === 'string' ? NAVIGABLE_TABS[d.navigate] : undefined;
      if (suggestion) setPendingNavigate(suggestion.tab);
      setMessages((p) => [
        ...p,
        { role: 'jimmy', text: d.reply || d.error || 'Je n’ai pas pu terminer cette action.' },
      ]);
    } catch (err: any) {
      setMessages((p) => [
        ...p,
        {
          role: 'jimmy',
          text:
            err?.name === 'AbortError'
              ? 'La réponse a pris trop de temps — réessayez, je répondrai plus vite.'
              : 'Je ne peux pas joindre mon poste de contrôle pour le moment.',
        },
      ]);
    } finally {
      window.clearTimeout(abortTimer);
      setLoading(false);
    }
  };

  const prompts = [
    'Où sont les machines à vendre ?',
    'Quelles entreprises appeler en premier ?',
    'Ouvre les affaires',
    'Comment enregistrer un appel ?',
  ];

  return (
    <Drawer
      isOpen={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      side="end"
      width={520}
      padding={0}
      label="Assistant Jimmy"
    >
      <div className="flex flex-col h-full bg-[#FFFCFA]">
        <div className="px-6 pt-4 pb-2 bg-white border-b border-orange-100">
          <DrawerHeader
            title="Jimmy"
            subtitle="Votre éclaireur machines en Suisse"
            onOpenChange={(isOpen) => {
              if (!isOpen) onClose();
            }}
            endContent={
              <div className="inline-flex items-center gap-1.5">
                <StatusDot variant="success" isPulsing label="En ligne" />
                <span className="text-xs font-semibold text-emerald-700">En ligne</span>
              </div>
            }
          />
        </div>

        <div className="px-6 pt-3 pb-2 bg-white border-b border-orange-100 flex items-center gap-3">
          <div className="h-14 w-14 shrink-0">
            <img
              src={JIMMY_MASCOT_SRC[mascotState]}
              alt={JIMMY_MASCOT_ALT[mascotState]}
              aria-label="Mascotte Jimmy"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="text-xs text-slate-600">
            Posez une question à Jimmy sur vos dossiers machines, vos envois du jour ou vos cantons actifs.
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          <ChatLayout
            composer={
              <ChatComposer
                value={text}
                onChange={setText}
                onSubmit={(val) => void submitMessage(val)}
                placeholder="Écrivez à Jimmy…"
                isDisabled={loading}
                isStopShown={loading}
              />
            }
          >
            <ChatMessageList>
              <div className="p-4 space-y-4">
                {messages.length === 1 && (
                  <div>
                    <p className="text-xs font-medium text-slate-500 mb-2.5">
                      Que voulez-vous faire ?
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {prompts.map((p) => (
                        <Button
                          key={p}
                          label={p}
                          variant="secondary"
                          size="sm"
                          icon={<ArrowUpRight className="w-3.5 h-3.5 text-[#EA580C]" />}
                          onClick={() => void submitMessage(p)}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m, i) => (
                  <ChatMessage
                    key={i}
                    sender={m.role === 'user' ? 'user' : 'assistant'}
                    name={m.role === 'user' ? 'Vous' : 'Jimmy'}
                  >
                    <ChatMessageBubble>{m.text}</ChatMessageBubble>
                  </ChatMessage>
                ))}

                {loading && (
                  <ChatMessage sender="assistant" name="Jimmy">
                    <ChatMessageBubble>Jimmy vérifie le terrain…</ChatMessageBubble>
                  </ChatMessage>
                )}

                {!loading && pendingNavigate && (
                  <div>
                    <Button
                      label={`Voir : ${NAVIGABLE_TABS[pendingNavigate].label}`}
                      variant="secondary"
                      size="sm"
                      icon={<ArrowUpRight className="w-3.5 h-3.5 text-[#EA580C]" />}
                      onClick={() => onNavigate(pendingNavigate)}
                    />
                  </div>
                )}
              </div>
            </ChatMessageList>
          </ChatLayout>
        </div>
      </div>
    </Drawer>
  );
}
