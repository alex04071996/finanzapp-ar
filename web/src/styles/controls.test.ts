// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Fase 12-3 — los controles de formulario dibujan su borde con `border-control` (≥ 3:1,
// contrast.test.ts), no con `--border` (tarjetas, decorativo) ni con `--input` (relleno).
const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('bordes de controles de formulario', () => {
  it.each(['components/ui/input.tsx', 'components/ui/select.tsx', 'components/ui/checkbox.tsx'])('%s usa border-control', (p) => {
    const src = file(p);
    expect(src).toContain('border-control');
    expect(src).not.toMatch(/(?<![\w-])border-(input|border)\b/);
  });
  it('el switch apagado marca su contorno con border-control', () => {
    expect(file('components/ui/switch.tsx')).toContain('data-unchecked:border-control');
  });
  it('las opciones tipo pastilla sin elegir usan border-control', () => {
    for (const p of ['features/income/JobDialogs.tsx', 'features/debit/AccountDialogs.tsx', 'features/credit/CardDialogs.tsx', 'features/credit/NearCutoffBanner.tsx', 'features/settings/AppearanceSection.tsx', 'components/layout/RecordMovementButton.tsx']) {
      expect(file(p), p).not.toContain("'border-border hover:bg-muted'");
      expect(file(p), p).toContain('border-control');
    }
  });
});
