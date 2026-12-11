// Fix C1 — render en jsdom con el React del móvil (no el del workspace web) y
// registro de los errores no atrapados de React 19 (`onUncaughtError`): así una
// prueba ve exactamente lo que en el teléfono cerraba la app.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Rendered {
  container: HTMLElement;
  errors: Error[];
  text: () => string;
  rerender: (ui: ReactNode) => Promise<void>;
  unmount: () => Promise<void>;
}

export async function render(ui: ReactNode): Promise<Rendered> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const errors: Error[] = [];
  let root: Root;
  await act(async () => {
    root = createRoot(container, {
      onUncaughtError: (e) => errors.push(e as Error),
      onCaughtError: () => {},
      onRecoverableError: () => {},
    });
    root.render(ui);
  });
  return {
    container,
    errors,
    text: () => container.textContent ?? '',
    rerender: (next) => act(async () => root.render(next)),
    unmount: () =>
      act(async () => {
        root.unmount();
        container.remove();
      }),
  };
}

/** Deja correr promesas y renders pendientes. */
export const flush = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));
