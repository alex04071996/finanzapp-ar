import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  CreditCard,
  CreditCycleWithBalance,
  CreditTransaction,
  DebitAccount,
  SummaryResponse,
  SyncBundleResponse,
} from '@finanzapp/contracts';
import {
  accountsFromBundle,
  cardsFromBundle,
  currentCycleFromBundle,
  cycleTransactionsFromBundle,
  daysBetween,
  debitTotalsFromBundle,
  debitTotalsFromSummary,
  homeFromBundle,
  homeFromSummary,
} from '../selectors';

// ─────────────────────────────────────────────────────────────────────────
// Consistencia de la lectura sin servidor: lo derivado del paquete debe ser
// IGUAL a la respuesta en línea de cada endpoint. Usa respuestas reales de dev
// capturadas en el mismo instante (FZ_OFFLINE_FIXTURES = carpeta FUERA del
// repo: son datos reales y nunca se versionan). Sin la variable, se omite.
// ─────────────────────────────────────────────────────────────────────────

const DIR = process.env.FZ_OFFLINE_FIXTURES;
const RUN = Boolean(DIR && existsSync(join(DIR, 'sync_bundle.json')));
const read = <T>(f: string): T => JSON.parse(readFileSync(join(DIR!, `${f}.json`), 'utf8')) as T;
const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));

describe('selectores (unitarios)', () => {
  it('días entre fechas civiles (cruza mes y año)', () => {
    expect(daysBetween('2026-11-24', '2026-12-02')).toBe(8);
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2026-11-24', '2026-11-20')).toBe(-4);
  });
});

(RUN ? describe : describe.skip)('selectores = endpoints en línea (datos de dev)', () => {
  const b = () => read<SyncBundleResponse>('sync_bundle');

  it('tarjetas: = GET /api/credit/cards, en el MISMO orden (Fase 6-3: created_at en el overview)', () => {
    expect(cardsFromBundle(b())).toEqual(read<CreditCard[]>('credit_cards'));
  });

  it('Fase 6-3: resumen y alertas del paquete = /api/summary y /api/notifications', () => {
    expect(b().summary).toEqual(read<SummaryResponse>('summary'));
    expect(b().alerts).toEqual(read('notifications'));
  });

  it('cuentas: = GET /api/debit/accounts (salvo updated_at)', () => {
    const online = read<DebitAccount[]>('debit_accounts');
    expect(byId(accountsFromBundle(b()))).toEqual(byId(online.map((a) => ({ ...a, updated_at: '' }))));
  });

  it('ciclo actual y sus compras: = GET …/cycles/current y GET /credit/transactions?cycleId=', () => {
    for (const card of read<CreditCard[]>('credit_cards')) {
      const online = read<CreditCycleWithBalance>(`cycle_current_${card.id}`);
      expect(currentCycleFromBundle(b(), card.id)).toEqual(online);
      const tx = read<CreditTransaction[]>(`cycle_tx_${online.id}`);
      expect(byId(cycleTransactionsFromBundle(b(), online.id)!)).toEqual(byId(tx));
    }
  });

  it('Inicio y totales de Débito: lo derivado del paquete (sin la sección summary) = /api/summary', () => {
    const s = read<SummaryResponse>('summary');
    const today = b().as_of;
    const { summary: _omit, ...legacy } = b();
    const off = homeFromBundle(legacy, today);
    const on = homeFromSummary(s);
    expect({ ...off, upcoming_payments: undefined }).toEqual({
      ...on,
      upcoming_payments: undefined,
      gastos_debito_mes: null,
      monthly_growth: null,
      unread_notifications: null,
    });
    const sortUp = (xs: typeof on.upcoming_payments) => [...xs].sort((x, y) => x.card_id.localeCompare(y.card_id));
    expect(sortUp(off.upcoming_payments)).toEqual(sortUp(on.upcoming_payments));
    expect(debitTotalsFromBundle(legacy)).toEqual(debitTotalsFromSummary(s));
  });

  it('Fase 6-3: con la sección summary, el Inicio sin conexión = el de en línea (todo, también gastos y alertas)', () => {
    const s = read<SummaryResponse>('summary');
    expect(homeFromBundle(b(), b().as_of)).toEqual(homeFromSummary(s));
  });
});
