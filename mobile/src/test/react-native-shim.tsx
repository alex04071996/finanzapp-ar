// Fix C1 — sustituto mínimo de `react-native` para pruebas de render en jsdom
// (vitest). Solo lo que usan las pantallas probadas: cada componente es un
// elemento DOM que conserva hijos, texto y `onPress`. No pretende imitar el
// layout; sirve para detectar errores de React (orden de hooks, búsquedas que
// truenan) en el ciclo real de render.
import { createElement, type ReactNode } from 'react';

type Props = { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; testID?: string; [k: string]: unknown };

const box =
  (tag: string) =>
  ({ children, onPress, accessibilityLabel, testID }: Props) =>
    createElement(tag, { onClick: onPress, 'aria-label': accessibilityLabel, 'data-testid': testID }, children as ReactNode);

export const View = box('div');
export const ScrollView = box('div');
export const SafeAreaView = box('div');
export const KeyboardAvoidingView = box('div');
export const Text = box('span');
export const TouchableOpacity = box('button');
export const Pressable = box('button');
export const ActivityIndicator = () => createElement('span', { role: 'progressbar' });
export const Modal = ({ visible, children }: Props & { visible?: boolean }) => (visible ? createElement('div', null, children as ReactNode) : null);
export const TextInput = ({ value, onChangeText }: Props & { value?: string; onChangeText?: (v: string) => void }) =>
  createElement('input', { value: value ?? '', onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value) });
export const Switch = ({ value }: Props & { value?: boolean }) => createElement('input', { type: 'checkbox', checked: !!value, readOnly: true });
export function FlatList<T>({ data, renderItem }: { data: T[]; renderItem: (i: { item: T; index: number }) => ReactNode }) {
  return createElement('div', null, ...(data ?? []).map((item, index) => renderItem({ item, index })));
}

export const Alert = { alert: () => {} };
export const Platform = { OS: 'android', select: <T,>(o: { android?: T; default?: T }) => o.android ?? o.default };
export const StyleSheet = { create: <T,>(s: T) => s, hairlineWidth: 1 };
export const useColorScheme = () => 'light';
export const Linking = { openURL: async () => {} };
export const AppState = { currentState: 'active', addEventListener: () => ({ remove: () => {} }) };
