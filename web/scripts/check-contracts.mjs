#!/usr/bin/env node
// Convención (Fase 2/3a): TODO tipo de request/response de la API vive en
// @finanzapp/contracts; la web NO define tipos de API propios. Este chequeo
// barato falla si web/src declara interfaces/tipos con forma de contrato
// (*Request, *Response, *Dto). Uso: npm run check:contracts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src', import.meta.url));
const PATTERN = /^\s*(?:export\s+)?(?:interface|type)\s+(\w*(?:Request|Response|Dto))\b/gm;
const IGNORE = new Set(['routeTree.gen.ts']);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx)$/.test(name) && !IGNORE.has(name)) yield path;
  }
}

const offenders = [];
for (const file of files(root)) {
  for (const m of readFileSync(file, 'utf8').matchAll(PATTERN)) {
    offenders.push(`${relative(process.cwd(), file)}: ${m[1]}`);
  }
}

if (offenders.length) {
  console.error('Tipos de API definidos fuera de @finanzapp/contracts:');
  for (const o of offenders) console.error(`  - ${o}`);
  console.error('Muévelos a packages/contracts e impórtalos con `import type`.');
  process.exit(1);
}
console.log('check:contracts OK — la web no define tipos de API propios.');
