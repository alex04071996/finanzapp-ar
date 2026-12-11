import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// Módulo .mjs compartido con web/ (las pruebas no pasan por el tsc de la app).
import { listSources, scanHookOrder } from '../../../../scripts/lib/hook-order-scan.mjs';

// Fix C1 — ninguna pantalla ni componente del móvil llama hooks después de un
// `return` temprano (la causa del cierre al abrir una tarjeta en el APK 1.7/1.8).
const root = path.resolve(__dirname, '../../..');
const ts = createRequire(path.join(root, 'package.json'))('typescript');

describe('regla de hooks (móvil)', () => {
  it('ningún hook después de un return temprano en app/ ni src/', () => {
    const files = [...listSources(path.join(root, 'app')), ...listSources(path.join(root, 'src'))];
    expect(files.length).toBeGreaterThan(50);
    expect(scanHookOrder(ts, files, root)).toEqual([]);
  });

  it('el analizador detecta el patrón del fallo', () => {
    const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
    const os = createRequire(import.meta.url)('node:os') as typeof import('node:os');
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')), 'Bad.tsx');
    fs.writeFileSync(f, 'export default function Bad({ x }) {\n  const a = useState(0);\n  if (!x) return null;\n  const r = useRef(false);\n  useEffect(() => {}, []);\n  const cb = () => useNotAHook();\n  return null;\n}\n');
    expect(scanHookOrder(ts, [f], path.dirname(f))).toEqual([
      'Bad.tsx:4 Bad: useRef después del return de la línea 3',
      'Bad.tsx:5 Bad: useEffect después del return de la línea 3',
    ]);
  });
});
