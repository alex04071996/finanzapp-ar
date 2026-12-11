import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AxiosError } from 'axios';
import { useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { useAuth } from '@/hooks/useAuth';
import { notifyDialog } from '@/lib/dialog';
import { AppInput } from '@/components/ui/AppInput';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

type ProfilePatch = { full_name?: string; email?: string; username?: string };

function EditProfileScreen() {
  const router = useRouter();
  const { user, logout, refreshUser } = useAuth();

  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const mutation = useMutation({
    mutationFn: (patch: ProfilePatch) => authApi.updateProfile(patch),
    onSuccess: async (res) => {
      if (res.sessions_invalidated) {
        // El servidor ya cerró todas las sesiones: los pendientes se conservan
        // en el teléfono y se envían al volver a entrar.
        await logout({ force: true });
        await notifyDialog(
          'Sesión cerrada',
          'Tus credenciales cambiaron. Inicia sesión de nuevo.',
        );
        router.replace('/login');
      } else {
        await refreshUser();
        await notifyDialog('✓', 'Perfil actualizado.');
        router.back();
      }
    },
    onError: (e) => {
      const msg =
        (e as AxiosError<{ message?: string }>).response?.data?.message ??
        'No se pudo actualizar el perfil.';
      setError(String(msg));
    },
  });

  function onSave() {
    setError('');
    setInfo('');
    const patch: ProfilePatch = {};
    const fn = fullName.trim();
    const em = email.trim();
    const un = username.trim();
    if (fn && fn !== (user?.full_name ?? '')) patch.full_name = fn;
    if (em && em !== (user?.email ?? '')) patch.email = em;
    if (un && un !== user?.username) patch.username = un;

    if (Object.keys(patch).length === 0) {
      setInfo('Sin cambios que guardar.');
      return;
    }
    mutation.mutate(patch);
  }

  return (
    <ScrollView className="flex-1 bg-white dark:bg-gray-900" contentContainerClassName="p-6">
      <View className="mb-4">
        <AppInput
          label="Nombre completo"
          placeholder="Tu nombre"
          value={fullName}
          onChangeText={setFullName}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Correo electrónico"
          placeholder="tu@correo.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Nombre de usuario"
          credential="username"
          value={username}
          onChangeText={setUsername}
        />
      </View>

      <View className="mb-4 rounded-lg bg-surface px-3 py-2 dark:bg-gray-900">
        <Text className="text-xs text-gray-500 dark:text-gray-400">
          ⚠️ Cambiar el usuario o el correo cerrará tu sesión en todos los
          dispositivos.
        </Text>
      </View>

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}
      {info ? (
        <Text className="mb-3 text-gray-500 dark:text-gray-400">{info}</Text>
      ) : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onSave}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Guardar cambios
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(EditProfileScreen, 'Editar el perfil');
