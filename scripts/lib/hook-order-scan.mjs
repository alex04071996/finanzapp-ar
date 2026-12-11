// Fix C1 — guarda de la regla de hooks sin ESLint: en cada función de nivel
// superior (componentes y hooks), una llamada `useX()` en el cuerpo directo
// DESPUÉS de un `if (…) return …` cambia el número de hooks entre renders
// ("Rendered more hooks than during the previous render" → el APK se cerraba).
// Lo usan las pruebas de mobile/ y web/ (cada una pasa su `typescript`).
import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', 'android', 'ios', 'dist', '__tests__', 'test']);

export function listSources(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    if (SKIP.has(f) || f.startsWith('.')) continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) listSources(p, out);
    else if (/\.tsx?$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** Devuelve `archivo:línea función: useX después del return de la línea N`. */
export function scanHookOrder(ts, files, base = process.cwd()) {
  const hits = [];
  for (const file of files) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    const visitFn = (fn, name) => {
      if (!fn.body || !ts.isBlock(fn.body)) return;
      let returnedAt = 0;
      for (const st of fn.body.statements) {
        if (returnedAt) {
          const find = (n) => {
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^use[A-Z0-9]/.test(n.expression.text)) {
              hits.push(`${path.relative(base, file)}:${line(n)} ${name}: ${n.expression.text} después del return de la línea ${returnedAt}`);
            }
            if (ts.isFunctionLike(n)) return; // callbacks: no son hooks de este componente
            ts.forEachChild(n, find);
          };
          find(st);
        }
        if (!returnedAt && ts.isIfStatement(st)) {
          let has = false;
          const findReturn = (n) => {
            if (ts.isReturnStatement(n)) has = true;
            else if (!ts.isFunctionLike(n)) ts.forEachChild(n, findReturn);
          };
          findReturn(st);
          if (has) returnedAt = line(st);
        }
      }
    };
    for (const n of sf.statements) {
      if (ts.isFunctionDeclaration(n) && n.name) visitFn(n, n.name.text);
      else if (ts.isVariableStatement(n)) {
        for (const d of n.declarationList.declarations) {
          const init = d.initializer;
          if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) visitFn(init, d.name.getText(sf));
        }
      }
    }
  }
  return hits;
}
