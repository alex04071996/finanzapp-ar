import { useState } from 'react';
import { Switch, Text, TouchableOpacity, View } from 'react-native';
import type { DebitAccount, JobKind } from '@finanzapp/contracts';
import { AppInput } from '@/components/ui/AppInput';
import { formatCurrency } from '@/lib/format';
import { breakdownPreview, originSuggestions, suggestVat, type BreakdownInput } from '@/lib/jobMath';
import { JOB_KIND_LABELS } from '@/constants/categoryLabels';
import { valuesOf } from '../../lib/values';

// Fase 11-1 — piezas de los formularios de cobro y venta rápida. Fase 11-2: tipo
// (servicio | artículo) y origen con sugerencias de los ya usados.

export function AccountChoice({ accounts, selected, onSelect }: { accounts: DebitAccount[]; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <View className="mb-4" accessibilityRole="radiogroup" accessibilityLabel="Cuenta destino">
      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Cuenta destino</Text>
      {accounts.map((a) => (
        <TouchableOpacity
          key={a.id}
          onPress={() => onSelect(a.id)}
          accessibilityRole="radio"
          accessibilityState={{ selected: selected === a.id }}
          className={`mb-2 min-h-11 flex-row items-center justify-between rounded-lg border px-4 py-3 ${selected === a.id ? 'border-primary bg-primary/10' : 'border-control bg-white dark:bg-gray-800'}`}
        >
          <Text className="text-base text-gray-900 dark:text-gray-100">{a.name}</Text>
          <Text className="text-sm text-gray-500 dark:text-gray-400">{formatCurrency(a.total_balance)}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function SwitchRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View className="mb-4 flex-row items-center justify-between gap-3">
      <View className="flex-1">
        <Text className="text-base text-gray-900 dark:text-gray-100">{label}</Text>
        {hint ? <Text className="text-xs text-gray-500 dark:text-gray-400">{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

export function BreakdownInputs({ value, onChange }: { value: BreakdownInput; onChange: (b: BreakdownInput) => void }) {
  const [vatTouched, setVatTouched] = useState(Boolean(value.vat));
  const p = breakdownPreview(value);
  return (
    <View className="mb-4 rounded-2xl border border-gray-200 p-3 dark:border-gray-700">
      <View className="mb-3 flex-row gap-3">
        <View className="flex-1">
          <AppInput label="Subtotal" placeholder="0.00" keyboardType="decimal-pad" value={value.subtotal} onChangeText={(v) => onChange({ ...value, subtotal: v, vat: vatTouched ? value.vat : suggestVat(v) })} />
        </View>
        <View className="flex-1">
          <AppInput
            label="IVA trasladado"
            placeholder="0.00"
            keyboardType="decimal-pad"
            value={value.vat}
            onChangeText={(v) => {
              setVatTouched(true);
              onChange({ ...value, vat: v });
            }}
          />
        </View>
      </View>
      <View className="mb-3 flex-row gap-3">
        <View className="flex-1">
          <AppInput label="Ret. ISR" placeholder="0.00" keyboardType="decimal-pad" value={value.isr} onChangeText={(v) => onChange({ ...value, isr: v })} />
        </View>
        <View className="flex-1">
          <AppInput label="Ret. IVA" placeholder="0.00" keyboardType="decimal-pad" value={value.vatWithheld} onChangeText={(v) => onChange({ ...value, vatWithheld: v })} />
        </View>
      </View>
      {p ? (
        <View accessible accessibilityLabel={`Neto ${p.net}; IVA neto por pagar ${p.vatPayable}; ingreso ${p.income}`}>
          <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">Neto que recibes: {formatCurrency(p.net)}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">IVA neto por pagar (dato): {formatCurrency(p.vatPayable)}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">Ingreso en Estadísticas: {formatCurrency(p.income)}</Text>
        </View>
      ) : (
        <Text className="text-xs text-gray-500 dark:text-gray-400">El IVA se sugiere al 16 % del subtotal; corrígelo si es otro.</Text>
      )}
    </View>
  );
}

export function QueuedNotice() {
  return (
    <View className="mb-4 rounded-lg bg-yellow-100 px-3 py-2 dark:bg-yellow-900/30">
      <Text className="text-sm text-warning">Sin conexión. Quedó guardado y se registrará al volver la conexión.</Text>
    </View>
  );
}

const KINDS = valuesOf<JobKind>({ service: true, item: true });

export function KindChoice({ value, onChange }: { value: JobKind; onChange: (k: JobKind) => void }) {
  return (
    <View className="mb-4" accessibilityRole="radiogroup" accessibilityLabel="Tipo">
      <Text className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Tipo</Text>
      <View className="flex-row gap-2">
        {KINDS.map((k) => (
          <TouchableOpacity
            key={k}
            onPress={() => onChange(k)}
            accessibilityRole="radio"
            accessibilityState={{ selected: value === k }}
            className={`min-h-11 flex-1 items-center justify-center rounded-lg border px-3 ${value === k ? 'border-primary bg-primary' : 'border-control bg-white dark:bg-gray-800'}`}
          >
            <Text className={`text-base font-semibold ${value === k ? 'text-on-primary' : 'text-gray-900 dark:text-gray-100'}`}>{JOB_KIND_LABELS[k]}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

/** Origen libre; debajo, los ya usados que coinciden (tocar uno lo escribe). */
export function OriginInput({ value, onChange, known }: { value: string; onChange: (v: string) => void; known: readonly (string | null | undefined)[] }) {
  const tips = originSuggestions(known, value);
  return (
    <View className="mb-4">
      <AppInput label="Origen (opcional)" placeholder="Ej. Mercado Libre, en persona" value={value} onChangeText={onChange} maxLength={60} autoCapitalize="sentences" />
      {tips.length ? (
        <View className="mt-2 flex-row flex-wrap gap-2" accessibilityLabel="Orígenes usados antes">
          {tips.map((o) => (
            <TouchableOpacity
              key={o}
              onPress={() => onChange(o)}
              accessibilityRole="button"
              accessibilityLabel={`Usar origen ${o}`}
              className="min-h-11 justify-center rounded-full border border-control px-4"
            >
              <Text className="text-sm text-gray-900 dark:text-gray-100">{o}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}
