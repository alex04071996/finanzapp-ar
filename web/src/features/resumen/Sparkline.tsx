// Mini-gráfica de tendencia (maqueta: 120×32 escalado a 40px de alto, trazo 2px
// sin escalar). Decorativa (aria-hidden): el valor y la variación ya están en
// texto. Los huecos (null) cortan la línea — nunca se interpolan.
export function Sparkline({ values, color }: { values: (number | null)[]; color: string }) {
  const points = values.map((v, i) => ({ i, v }));
  const known = points.filter((p): p is { i: number; v: number } => p.v !== null);
  if (known.length < 2) return <div aria-hidden="true" className="h-10" />;

  const min = Math.min(...known.map((p) => p.v));
  const max = Math.max(...known.map((p) => p.v));
  const span = max - min || 1;
  const n = Math.max(values.length - 1, 1);
  const x = (i: number) => (i / n) * 120;
  const y = (v: number) => 28 - ((v - min) / span) * 24; // margen de 4px arriba/abajo

  // Segmentos continuos (se cortan en cada hueco).
  const segments: string[] = [];
  let current: string[] = [];
  for (const p of points) {
    if (p.v === null) {
      if (current.length > 1) segments.push(current.join(' '));
      current = [];
    } else {
      current.push(`${x(p.i).toFixed(2)},${y(p.v).toFixed(2)}`);
    }
  }
  if (current.length > 1) segments.push(current.join(' '));

  return (
    <svg viewBox="0 0 120 32" preserveAspectRatio="none" className="h-10 w-full" aria-hidden="true">
      {segments.map((pts, k) => (
        <polyline
          key={k}
          points={pts}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
