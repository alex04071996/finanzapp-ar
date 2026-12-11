import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { AppCard } from '@/components/ui/AppCard';
import { alertDialog } from '@/lib/dialog';
import {
  getHour,
  HOURS,
  permissionGranted,
  requestPermission,
  scheduledCount,
  sendTest,
  setHour,
  syncSchedule,
} from '@/lib/localNotifications';

// Fase 5 — Ajustes → Notificaciones (locales; ntfy retirado).
export function NotificationSettings() {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [hour, setHourState] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setGranted(await permissionGranted());
    setHourState(await getHour());
    setCount(await scheduledCount());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function activate() {
    if (await requestPermission()) {
      await syncSchedule({ force: true });
    } else {
      alertDialog(
        'Notificaciones desactivadas',
        'Android no permite mostrarlas. Actívalas en Ajustes de Android → Apps → FinanzApp → Notificaciones.',
      );
    }
    await refresh();
  }

  async function chooseHour(h: number) {
    setBusy(true);
    try {
      await setHour(h);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppCard>
      <Text className="text-sm text-gray-700 dark:text-gray-300">
        Avisos en este teléfono: pago de tarjeta (unos días antes y el día límite, solo si hay deuda), día de corte y
        corte mensual de tus cuentas.
      </Text>

      {granted === false ? (
        <View className="mt-3 gap-2">
          <Text className="text-sm text-warning">Las notificaciones están desactivadas.</Text>
          <Pressable onPress={() => void activate()} accessibilityRole="button" className="min-h-11 items-center justify-center rounded-lg bg-primary">
            <Text className="font-semibold text-on-primary">Activar notificaciones</Text>
          </Pressable>
          <Pressable onPress={() => void Linking.openSettings()} accessibilityRole="button" className="min-h-11 items-center justify-center">
            <Text className="font-medium text-accent">Abrir ajustes de Android</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <Text className="mb-2 mt-4 text-sm font-medium text-gray-700 dark:text-gray-300">Hora de los avisos</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {HOURS.map((h) => {
              const active = hour === h;
              return (
                <Pressable
                  key={h}
                  onPress={() => !busy && void chooseHour(h)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${h}:00`}
                  className={`min-h-11 min-w-14 items-center justify-center rounded-lg border px-3 ${
                    active ?'border-primary bg-primary' :'border-control'
                  }`}
                >
                  <Text className={active ? 'font-semibold text-on-primary' : 'text-gray-700 dark:text-gray-300'}>{h}:00</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Text className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            {count === null ? 'Calculando avisos…' : `${count} ${count === 1 ? 'aviso programado' : 'avisos programados'} (próximos 60 días).`}{' '}
            Pueden llegar con algunos minutos de retraso.
          </Text>
          <Pressable
            onPress={() => void sendTest().then(() => alertDialog('Notificación de prueba', 'Llegará en unos segundos.'))}
            accessibilityRole="button"
            className="mt-3 min-h-11 items-center justify-center rounded-lg border border-primary"
          >
            <Text className="font-semibold text-accent">Enviar notificación de prueba</Text>
          </Pressable>
        </>
      )}
    </AppCard>
  );
}
