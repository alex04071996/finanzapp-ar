import { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useRegistrationStore } from '@/stores/registration.store';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function RegisterStep1Screen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // pantalla sin header nativo
  const setStep1Data = useRegistrationStore((s) => s.setStep1Data);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function onContinue() {
    const u = username.trim();
    if (!u || /\s/.test(u)) {
      return setError('El usuario no puede estar vacío ni tener espacios');
    }
    if (u.length < 3 || u.length > 50) {
      return setError('El usuario debe tener entre 3 y 50 caracteres');
    }
    if (password.length < 12) {
      return setError('La contraseña debe tener al menos 12 caracteres');
    }
    if (confirm !== password) {
      return setError('Las contraseñas no coinciden');
    }
    if (!code.trim()) {
      return setError('El código de invitación es obligatorio');
    }
    setError('');
    setStep1Data({
      username: u,
      password,
      full_name: fullName.trim(),
      email: email.trim(),
      invitation_code: code.trim(),
    });
    router.push('/register/questions');
  }

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-gray-900"
      contentContainerClassName="p-6"
      contentContainerStyle={{ paddingTop: insets.top + 24 }}
    >
      <Text className="mb-1 text-center text-sm text-gray-500 dark:text-gray-400">
        Paso 1 de 2
      </Text>
      <Text className="mb-6 text-center text-2xl font-bold text-accent">
        Crear cuenta
      </Text>

      <View className="mb-3">
        <AppInput
          label="Nombre de usuario *"
          placeholder="Letras, números y guiones"
          credential="username"
          value={username}
          onChangeText={setUsername}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Contraseña *"
          placeholder="Mínimo 12 caracteres"
          credential="new-password"
          value={password}
          onChangeText={setPassword}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Confirmar contraseña *"
          credential="new-password"
          value={confirm}
          onChangeText={setConfirm}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Nombre completo"
          placeholder="Opcional"
          value={fullName}
          onChangeText={setFullName}
        />
      </View>

      <View className="mb-3">
        <AppInput
          label="Correo electrónico"
          placeholder="Opcional"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
      </View>

      <View className="mb-4">
        <AppInput
          label="Código de invitación *"
          placeholder="FNZ-XXXX-XXXX"
          autoCapitalize="characters"
          autoCorrect={false}
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
        />
      </View>

      {error ? <Text className="mb-3 text-danger">{error}</Text> : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onContinue}
      >
        <Text className="text-center text-base font-semibold text-on-primary">
          Continuar →
        </Text>
      </TouchableOpacity>

      <TouchableOpacity className="mt-4" onPress={() => router.back()}>
        <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
          ¿Ya tienes cuenta? Inicia sesión
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
