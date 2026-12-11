import { ActivityIndicator } from 'react-native';
import { cssInterop } from 'nativewind';

// Fase 12-2 — el color del indicador de carga sale de las clases del tema
// (`className="text-on-primary"`, `text-primary`…): NativeWind pasa `color` del estilo a la
// prop. Así ningún componente lleva un hex del acento. Se importa una vez en app/_layout.tsx.
cssInterop(ActivityIndicator, { className: { target: 'style', nativeStyleToProp: { color: true } } });
