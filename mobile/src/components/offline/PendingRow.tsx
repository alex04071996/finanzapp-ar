import { Alert, Pressable, Text, View } from 'react-native';
import type { useRouter } from 'expo-router';
import { formatCurrency, formatDate } from '@/lib/format';
import { fromCents, type ParsedPending } from '@/offline/pendingEffects';
import { TYPE_LABEL } from '@/offline/reasons';
import { categoryLabel } from '@/constants/categories';
import { canEdit } from '@/offline/repo';
import { discardRegistration } from '@/offline/runtime';
import { labelOf } from '@/lib/labelOf';
import { dividendKeyOf } from '@/offline/dividendKey';
import { jobIdOf } from '@/offline/jobKey';

type Router = ReturnType<typeof useRouter>;

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-3 — un pendiente dentro de las listas (Inicio, tarjeta, cuenta) con la
// marca "Pendiente" / "Enviando" / "Por revisar". Tocarlo: editar (si nunca
// salió del teléfono) o borrar localmente; por revisar → su pantalla.
// ─────────────────────────────────────────────────────────────────────────

// Formulario precargado de cada tipo (modo "editar pendiente").
export function openEditor(p: ParsedPending, router: Router): boolean {
  const pendingId = p.op.id;
  switch (p.type) {
    case 'credit_purchase':
      if (!p.cardId) return false;
      router.push({ pathname: '/credit/[cardId]/transactions/new', params: { cardId: p.cardId, pendingId } });
      return true;
    case 'debit_expense':
    case 'debit_deposit':
      if (!p.accountId) return false;
      router.push({ pathname: '/debit/[accountId]/transactions/new', params: { accountId: p.accountId, pendingId } });
      return true;
    case 'card_payment':
      if (!p.cardId) return false;
      router.push({ pathname: '/credit/[cardId]', params: { cardId: p.cardId, pay: '1', pendingId } });
      return true;
    case 'transfer':
      router.push({ pathname: '/debit/transfer', params: { pendingId } });
      return true;
    case 'recurring_confirm': // Fase 8a-1
      if (!p.templateId || !p.dueDate) return false;
      router.push({ pathname: '/recurring/confirm', params: { template: p.templateId, date: p.dueDate, pendingId } });
      return true;
    case 'dividend_confirm': { // Fase 10b-1
      const key = dividendKeyOf(p.op);
      if (!key) return false;
      router.push({ pathname: '/recurring/dividend', params: { key, pendingId } });
      return true;
    }
    case 'job_payment': { // Fase 11-1
      const jobId = jobIdOf(p.op.endpoint);
      if (!jobId) return false;
      router.push({ pathname: '/income/pay', params: { job: jobId, pendingId } });
      return true;
    }
    case 'job_quick_sale':
      router.push({ pathname: '/income/sale', params: { pendingId } });
      return true;
    default:
      return false;
  }
}

export function confirmDiscard(p: ParsedPending): void {
  const maybeSent = p.op.attempts > 0 && p.op.status !== 'por_revisar';
  Alert.alert(
    'Descartar registro',
    maybeSent
      ? 'Ya se intentó enviar: puede que el servidor sí lo haya registrado. Descartarlo solo lo quita de este teléfono. ¿Continuar?'
      : 'Se borrará de este teléfono y no se enviará. No se puede deshacer.',
    [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: () => void discardRegistration(p.op.id) },
    ],
  );
}

export function openPendingActions(p: ParsedPending, router: Router): void {
  if (p.op.status === 'por_revisar') {
    router.push('/settings/pending');
    return;
  }
  if (p.op.status === 'enviando') {
    Alert.alert('Enviándose', 'Este registro se está enviando ahora mismo.');
    return;
  }
  const editable = canEdit(p.op) && p.type !== 'legacy' && p.type !== 'recurring_skip' && p.type !== 'dividend_skip';
  Alert.alert(
    labelOf(TYPE_LABEL, p.type, 'Registro'),
    editable ? 'Aún no se envía al servidor.' : 'Ya se intentó enviar: se reintentará solo. Solo puedes descartarlo.',
    [
      { text: 'Cancelar', style: 'cancel' },
      ...(editable ? [{ text: 'Editar', onPress: () => void openEditor(p, router) }] : []),
      { text: 'Borrar', style: 'destructive' as const, onPress: () => confirmDiscard(p) },
    ],
  );
}

const BADGE: Record<string, { text: string; cls: string }> = {
  pendiente: { text: 'Pendiente', cls: 'bg-yellow-100 text-warning dark:bg-yellow-900/40' },
  enviando: { text: 'Enviando', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' },
  por_revisar: { text: 'Por revisar', cls: 'bg-red-100 text-danger dark:bg-red-900/40' },
};

// Signo desde la cuenta/tarjeta que se mira (en el Inicio: el natural del tipo).
function signFor(p: ParsedPending, accountId?: string): '+' | '−' {
  if (p.effect === 'debit_deposit') return '+';
  if (p.effect === 'transfer' && accountId && p.toAccountId === accountId) return '+';
  if (p.effect === 'card_payment' && !accountId) return '−';
  return '−';
}

export function PendingRow({ p, router, accountId }: { p: ParsedPending; router: Router; accountId?: string }) {
  const badge = BADGE[p.op.status] ?? BADGE.pendiente!;
  const sign = signFor(p, accountId);
  return (
    <Pressable
      onPress={() => openPendingActions(p, router)}
      accessibilityRole="button"
      accessibilityLabel={`${labelOf(TYPE_LABEL, p.type, 'Registro')} ${badge.text.toLowerCase()}: ${p.description}, ${formatCurrency(fromCents(p.amountCents))}`}
      className="min-h-14 flex-row items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-700"
    >
      <View className="mr-3 flex-1">
        <View className="flex-row items-center">
          <Text className={`mr-2 overflow-hidden rounded px-1.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>{badge.text}</Text>
          <Text className="flex-1 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
            {p.description || labelOf(TYPE_LABEL, p.type, 'Registro')}
          </Text>
        </View>
        <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
          {labelOf(TYPE_LABEL, p.type, 'Registro')}
          {p.installments ? ` a ${p.installments} meses` : ''}
          {p.category ? ` · ${categoryLabel(p.category)}` : ''} · {formatDate(p.date)}
        </Text>
      </View>
      <Text className={`text-sm font-semibold tabular-nums ${sign === '+' ? 'text-success' : 'text-gray-900 dark:text-gray-100'}`}>
        {sign}
        {formatCurrency(fromCents(p.amountCents))}
      </Text>
    </Pressable>
  );
}

// "Con pendientes: $X" debajo de un valor confirmado (solo si cambia).
export function WithPendings({ confirmed, projected, label = 'Con pendientes' }: { confirmed: string; projected: string; label?: string }) {
  if (Number(confirmed).toFixed(2) === Number(projected).toFixed(2)) return null;
  return (
    <Text className="mt-0.5 text-xs font-medium text-warning" accessibilityLabel={`${label}: ${formatCurrency(projected)}`}>
      {label}: {formatCurrency(projected)}
    </Text>
  );
}
