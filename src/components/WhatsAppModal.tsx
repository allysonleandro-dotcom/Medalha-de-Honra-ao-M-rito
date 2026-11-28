import { Check, Copy, MessageCircle, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AgraciadoRecord, CredenciamentoState } from '../types.ts';
import { formatTime } from '../utils/formatters.ts';

interface WhatsAppModalProps {
  isOpen: boolean;
  state: CredenciamentoState;
  onClose: () => void;
}

function buildWhatsAppMessage(
  state: CredenciamentoState,
  list: AgraciadoRecord[]
): string {
  const updatedAtIso = state.lastUpdated || new Date().toISOString();
  const updatedDate = new Date(updatedAtIso).toLocaleDateString('pt-BR');
  const updatedTime = formatTime(updatedAtIso);

  const header = [
    `*${state.event.title.toUpperCase()}*`,
    `*Lista de Agraciados Presentes*`,
    `${updatedDate} · Atualizado às ${updatedTime}`,
    `Total credenciado: *${list.length} de ${state.agraciados.length}*`,
  ];

  if (list.length === 0) {
    return [
      ...header,
      '',
      'Nenhum agraciado realizou check-in até o momento.',
    ].join('\n');
  }

  const items = list.map((item, idx) => {
    const lines = [
      `${idx + 1}. *${item.name}*`,
      `   • Indicante: ${item.indicanteName}${item.indicantePartyState ? ` (${item.indicantePartyState})` : ''}`,
      `   • Check-in: ${formatTime(item.checkedInAt)} · ${item.posto ?? 'Plenário Ulysses Guimarães'}`,
    ];
    if (item.representativeName) {
      lines.push(`   • Representante: ${item.representativeName}`);
    }
    if (item.notes) {
      lines.push(`   • Obs.: ${item.notes}`);
    }
    return lines.join('\n');
  });

  return [...header, '', ...items].join('\n\n');
}

export function WhatsAppModal({ isOpen, state, onClose }: WhatsAppModalProps) {
  const [sortBy, setSortBy] = useState<'arrival' | 'name'>('arrival');
  const [customText, setCustomText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const sortedPresent = useMemo(() => {
    return state.agraciados
      .filter((g) => g.checkedIn)
      .sort((a, b) => {
        if (sortBy === 'arrival') {
          return (a.checkedInAt ?? '').localeCompare(b.checkedInAt ?? '');
        }
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [state.agraciados, sortBy]);

  const generatedMessage = useMemo(
    () => buildWhatsAppMessage(state, sortedPresent),
    [state, sortedPresent]
  );

  useEffect(() => {
    if (!isOpen) {
      setCustomText(null);
      setCopied(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const finalMessage = customText ?? generatedMessage;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(finalMessage)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(finalMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback gracefully if clipboard is unavailable
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="w-5 h-5 text-[#128C7E]" />
            <div>
              <h2 className="font-display font-bold text-base text-slate-900">
                Enviar Agraciados Presentes no WhatsApp ({sortedPresent.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Mensagem formatada para leitura rápida no celular — você pode editar antes de enviar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
            aria-label="Fechar janela do WhatsApp"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sort & Reset Bar */}
        <div className="px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">Ordenação:</span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => {
                  setSortBy('arrival');
                  setCustomText(null);
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                  sortBy === 'arrival'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ordem de chegada
              </button>
              <button
                type="button"
                onClick={() => {
                  setSortBy('name');
                  setCustomText(null);
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                  sortBy === 'name'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ordem alfabética
              </button>
            </div>
          </div>

          {customText !== null && (
            <button
              type="button"
              onClick={() => setCustomText(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar mensagem padrão</span>
            </button>
          )}
        </div>

        {/* Editable Message Body */}
        <div className="p-6 flex-1 overflow-y-auto bg-slate-50">
          <label htmlFor="whatsapp-message" className="block text-xs font-semibold text-slate-600 mb-2">
            Pré-visualização / Edição da Mensagem
          </label>
          <textarea
            id="whatsapp-message"
            value={finalMessage}
            onChange={(e) => setCustomText(e.target.value)}
            rows={14}
            className="w-full p-4 text-sm font-sans leading-relaxed text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#128C7E] resize-y"
          />
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-[#007A33]" />
                <span className="text-[#007A33]">Mensagem copiada!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-slate-500" />
                <span>Copiar Mensagem</span>
              </>
            )}
          </button>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold bg-[#128C7E] hover:bg-[#0E7367] text-white rounded-lg transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Enviar pelo WhatsApp</span>
          </a>
        </div>
      </div>
    </div>
  );
}
