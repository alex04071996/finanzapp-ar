import { useState } from 'react';
import { useSyncStore } from './runtime';
import type { PendingOp } from './types';

// Fase 6-3 — formulario en modo "editar pendiente" / "corregir y reenviar": el
// pendiente y su cuerpo, tomados UNA vez al abrir (el formulario manda después).
export interface PendingDraft {
  op: PendingOp;
  body: Record<string, unknown>;
}

export function usePendingDraft(pendingId: string | undefined): PendingDraft | null {
  const [draft] = useState<PendingDraft | null>(() => {
    if (!pendingId) return null;
    const op = useSyncStore.getState().pendingOps.find((o) => o.id === pendingId);
    if (!op) return null;
    try {
      return { op, body: (JSON.parse(op.body) as Record<string, unknown>) ?? {} };
    } catch {
      return { op, body: {} };
    }
  });
  return draft;
}

export const draftStr = (d: PendingDraft | null, k: string, fallback = ''): string => {
  const v = d?.body[k];
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback;
};
