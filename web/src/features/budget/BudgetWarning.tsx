import { TriangleAlert } from 'lucide-react';
import { NOTICE_SEPARATOR } from './useBudgetNotice';

// Fase 8a-2 — separa "Compra registrada\nAviso de presupuesto: …" y muestra el
// aviso resaltado (ícono + texto; no bloquea nada).
export function splitNotice(message: string | null): [string, string | null] {
  if (!message) return ['', null];
  const i = message.indexOf(NOTICE_SEPARATOR);
  return i < 0 ? [message, null] : [message.slice(0, i), message.slice(i + NOTICE_SEPARATOR.length)];
}

export function BudgetWarning({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-left text-sm text-foreground">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}
