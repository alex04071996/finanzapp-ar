import { useEffect, useRef } from 'react';

// Las gráficas son role="img": sus capas <svg>/<g> de Recharts 3 no deben ser
// paradas de Tab (Chromium las enfoca). Mismo arreglo que AccountsChart.
export function useNoTabStops<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const neutralize = () =>
      root.querySelectorAll('svg, g').forEach((el) => {
        if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
      });
    neutralize();
    const mo = new MutationObserver(neutralize);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return ref;
}
