#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// FinanzApp — Revisión visual con navegador real (SOLO dev).
//
//   node scripts/dev-review.mjs [--url http://localhost:5173] [--out <dir>]
//   node scripts/dev-review.mjs --only movements,form [--out <dir>]
//   node scripts/dev-review.mjs --only credit [--out <dir>]   (Fase 3c-2)
//   node scripts/dev-review.mjs --only debit [--out <dir>]    (Fase 3c-3)
//   node scripts/dev-review.mjs --only server [--out <dir>]   (Fase 10a-1.1: Servidor en Ajustes y franja)
//   node scripts/dev-review.mjs --only properties [--out <dir>] (Fase 10a-2: inmuebles y patrimonio total, simulados)
//   node scripts/dev-review.mjs --only brokers [--out <dir>] (Fase 10b: bolsa, liquidez neta y patrimonio total, simulados)
//   node scripts/dev-review.mjs --only income [--out <dir>] (Fase 11-1/11-2: ingresos extra, tipo y origen, simulados)
//   node scripts/dev-review.mjs --only fase12 [--out <dir>] (Fase 12-1: anular, devolución e historial de alertas, simulados)
//   node scripts/dev-review.mjs --only themes [--out <dir>] (Fase 12-2: pantallas y gráficas en claro/oscuro × 3 acentos; sin destello)
//   node scripts/dev-review.mjs --only c4,mobile [--out <dir>] (Fase 3c-4: conciliación, corte, ajustes,
//     alertas; y vista móvil a 390 px)
//   node scripts/dev-review.mjs --url http://localhost:8090 --only audit,bundle (Fase 3d: imagen de PROD
//     corriendo en dev: todas las pantallas × 1920/1366/390 × claro/oscuro + axe-core + violaciones de CSP;
//     bundle = JS descargado por ruta). axe-core vive junto a Playwright (PLAYWRIGHT_DIR, fuera del repo).
//
// --only (Fase 3c-1): revisión ACOTADA de la página Movimientos y/o del
// formulario rápido "Registrar movimiento" (1920×1080 y 1366×768, claro/oscuro).
// En ese modo TODA escritura al API (POST/PATCH/PUT/DELETE salvo el refresh)
// se intercepta en el navegador y responde 403 REAUTH_REQUIRED: nada toca la BD
// y se prueba el modal de contraseña encima de los diálogos (sin contraseña
// real: se cancela y se comprueba que lo escrito se conserva).
//
// Implementa las 7 fases de /design-review (ui-ux-pro-max) con Playwright
// (instalado FUERA del repo: PLAYWRIGHT_DIR = carpeta con su package.json; nunca en prod
// ni en imágenes). Para entrar SIN contraseña: crea una sesión web temporal con el script
// de DEV_SESSION_SCRIPT (`create` → JSON {sid, refresh_token}; `delete <sid>`; Fase 13-1:
// vive en la configuración de la instancia) (pipe → memoria → cookie del contexto de Playwright;
// nunca a archivos/logs/historial) y la BORRA al terminar, pase lo que pase.
//
// Salida: <out>/report.json + capturas PNG (en un directorio de trabajo, no en
// el repo). No correr a la vez que un build de Android (memoria del CT).
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// Fase 13-1: rutas de la instancia por entorno (nada fijo en el código).
const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR;
if (!PLAYWRIGHT_DIR || !process.env.DEV_SESSION_SCRIPT) {
  console.error('dev-review: define PLAYWRIGHT_DIR (Playwright instalado aparte) y DEV_SESSION_SCRIPT (crea/borra una sesión web de dev).');
  process.exit(2);
}
const require = createRequire(join(PLAYWRIGHT_DIR, 'package.json'));
const { chromium } = require('playwright');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const BASE = args.url ?? 'http://localhost:5173';
const OUT = resolve(args.out ?? 'dev-review-output');
const SESSION_SH = resolve(process.env.DEV_SESSION_SCRIPT);
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
  { name: '1024', width: 1024, height: 768 },
  { name: '1440', width: 1440, height: 900 },
  { name: '1920', width: 1920, height: 1080 },
];

const ONLY = args.only ? args.only.split(',') : null;
const report = { base: BASE, console: [], failedRequests: [], phases: {} };

// ── Sesión temporal (solo en memoria) ──
const session = JSON.parse(execFileSync(SESSION_SH, ['create'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
const host = new URL(BASE).hostname;

const browser = await chromium.launch();
try {
  async function newContext(viewport, theme, accent = 'indigo') {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await ctx.addCookies([
      { name: 'refresh_token', value: session.refresh_token, domain: host, path: '/api/auth', httpOnly: true, sameSite: 'Strict', secure: false },
    ]);
    await ctx.addInitScript(([t, a]) => {
      try { localStorage.setItem('fz-theme', t); localStorage.setItem('fz-accent', a); } catch {}
    }, [theme, accent]);
    // Fase 7a-2: el refresh de la web ROTA el token (el anterior vale 2 min). Al
    // cerrar un contexto se toma su cookie vigente para los siguientes; antes, el
    // segundo contexto de una corrida larga fallaba con el token ya vencido.
    const close = ctx.close.bind(ctx);
    ctx.close = async (...a) => {
      const c = (await ctx.cookies()).find((x) => x.name === 'refresh_token');
      if (c?.value) session.refresh_token = c.value;
      return close(...a);
    };
    return ctx;
  }

  async function open(ctx, path = '/') {
    const page = await ctx.newPage();
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) report.console.push({ type: m.type(), text: m.text().slice(0, 300) }); });
    page.on('pageerror', (e) => report.console.push({ type: 'pageerror', text: String(e).slice(0, 300) }));
    page.on('requestfailed', (r) => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/api/auth/refresh')) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    return page;
  }

  // Métricas comunes de una página (desbordes, objetivos táctiles, contraste,
  // controles sin nombre) — mismas reglas que las fases 2 y 4.
  const pageMetrics = (page) =>
    page.evaluate(() => {
      const doc = document.documentElement;
      const visible = (el) => el.offsetParent !== null || el.getClientRects().length > 0;
      const targets = [...document.querySelectorAll('a, button, input, select, [role="button"], [role="combobox"], [role="checkbox"], [role="switch"]')]
        .filter(visible)
        .map((el) => { const r = el.getBoundingClientRect(); return { name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), inline: getComputedStyle(el).display === 'inline' }; });
      const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
      const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 0.99) return c; } return { r: 255, g: 255, b: 255 }; };
      const contrast = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const t = walker.currentNode; const el = t.parentElement; const txt = t.textContent.trim();
        if (!txt || !el || el.closest('[aria-hidden="true"], .sr-only, svg')) continue;
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none' || !visible(el)) continue;
        if (el.closest('[disabled], [data-disabled], :disabled')) continue; // deshabilitados: exentos (WCAG 1.4.3)
        const fg = parse(cs.color); if (!fg) continue;
        const bg = bgOf(el); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) contrast.push({ text: txt.slice(0, 40), ratio: Math.round(ratio * 100) / 100 });
      }
      const unlabeled = [...document.querySelectorAll('button, a, input, select, [role="combobox"]')].filter(visible).filter((el) => {
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
        const labelled = el.id && document.querySelector(`label[for="${el.id}"]`);
        return !name && !labelled && !el.getAttribute('aria-labelledby');
      }).map((el) => el.outerHTML.slice(0, 100));
      return {
        horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
        under24: targets.filter((t) => !t.inline && (t.w < 24 || t.h < 24)),
        // Fase 3c-4: objetivos táctiles < 44 px (vista móvil); los 1×1 (sr-only/skip-link) no cuentan.
        under44: targets.filter((t) => !t.inline && t.w > 1 && (t.w < 44 || t.h < 44)),
        contrastFailures: contrast,
        unlabeled,
        h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
      };
    });

  // Bloquea toda escritura (respuesta simulada REAUTH_REQUIRED): nada toca la BD.
  const blocked = [];
  async function blockWrites(ctx) {
    await ctx.route('**/api/**', async (r) => {
      const req = r.request();
      if (req.method() === 'GET' || req.url().includes('/api/auth/refresh')) return r.continue();
      blocked.push(`${req.method()} ${new URL(req.url()).pathname}`);
      return r.fulfill({ status: 403, contentType: 'application/json', body: '{"statusCode":403,"code":"REAUTH_REQUIRED","message":"Confirma tu contraseña"}' });
    });
  }

  if (ONLY) {
    const SIZES = [{ name: '1920', width: 1920, height: 1080 }, { name: '1366', width: 1366, height: 768 }];
    report.phases.only = { movements: [], form: [] };
    // (credit se añade abajo si se pide)

    if (ONLY.includes('movements')) {
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const page = await open(ctx, '/movements?range=last_3_months');
          await page.getByRole('table').first().waitFor({ timeout: 10000 });
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          await page.screenshot({ path: join(OUT, `movimientos-${vp.name}-${theme}.png`) });
          if (vp.name === '1920' && theme === 'light') {
            // Filtros: "Elegir mes" (selector de mes + año), Tipo (casillas), búsqueda → URL.
            await page.getByLabel('Periodo').click();
            await page.getByRole('option', { name: 'Elegir mes' }).click();
            await page.getByRole('combobox', { name: 'Mes' }).click();
            await page.getByRole('option', { name: 'Octubre' }).click();
            await page.waitForLoadState('networkidle');
            entry.urlAfterMonth = new URL(page.url()).search;
            await page.getByRole('button', { name: /^Tipo/ }).click();
            await page.getByRole('checkbox', { name: 'Gasto' }).click();
            await page.keyboard.press('Escape');
            await page.getByLabel('Buscar en la descripción').fill('a');
            await page.waitForTimeout(700);
            await page.waitForLoadState('networkidle');
            entry.urlAfterFilters = new URL(page.url()).search;
            await page.screenshot({ path: join(OUT, 'movimientos-filtros.png') });
            await page.reload({ waitUntil: 'networkidle' });
            entry.filtersSurviveReload = (await page.getByLabel('Buscar en la descripción').inputValue()) === 'a';
            // Fila con partes: expandir.
            await page.goto(BASE + '/movements?range=all', { waitUntil: 'networkidle' });
            const first = page.getByRole('button', { name: /Ver las \d+ partes/ }).first();
            if (await first.count()) {
              // Localizador estable (aria-controls): el nombre cambia a "Ocultar…" al expandir.
              const expand = page.locator(`button[aria-controls="${await first.getAttribute('aria-controls')}"]`);
              await expand.click();
              entry.legsExpanded = await expand.getAttribute('aria-expanded');
              entry.focusKept = await expand.evaluate((el) => el === document.activeElement);
              entry.legsVisible = await page.locator(`#${await expand.getAttribute('aria-controls')}`).isVisible();
            }
            await page.screenshot({ path: join(OUT, 'movimientos-partes.png') });
            // Cargar más.
            const more = page.getByRole('button', { name: 'Cargar más' });
            entry.loadMore = (await more.count()) > 0;
            if (entry.loadMore) {
              const before = await page.getByRole('row').count();
              await more.click();
              await page.waitForFunction((n) => document.querySelectorAll('tr').length > n, before, { timeout: 10000 }).catch(() => {});
              entry.rowsAfterLoadMore = [before, await page.getByRole('row').count()];
              entry.focusAfterLoadMore = await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 30));
            }
            // Exportar → descarga real (GET).
            const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: 'Exportar a Excel' }).click()]);
            entry.download = dl.suggestedFilename();
            // Detalle editable → Editar → guardar (bloqueado → modal de contraseña ENCIMA) → cancelar.
            await page.goto(BASE + '/movements?range=last_3_months&kind=expense&source=debit', { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: /ver detalle/ }).first().click();
            const sheet = page.getByRole('dialog');
            await sheet.waitFor();
            entry.sheetMetrics = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, 'movimientos-detalle.png') });
            const editBtn = sheet.getByRole('button', { name: 'Editar' });
            if (await editBtn.count()) {
              await editBtn.click();
              const desc = sheet.getByLabel('Descripción', { exact: true });
              await desc.fill('Texto que no debe perderse');
              await sheet.getByRole('button', { name: 'Guardar cambios' }).click();
              const reauth = page.getByRole('dialog', { name: /Confirma tu contraseña/ });
              await reauth.waitFor({ timeout: 5000 });
              await page.getByLabel('Contraseña', { exact: true }).fill('x');
              entry.reauthOverSheet = { typedInModal: (await page.getByLabel('Contraseña', { exact: true }).inputValue()) === 'x' };
              await page.screenshot({ path: join(OUT, 'movimientos-reauth-sobre-panel.png') });
              await reauth.getByRole('button', { name: 'Cancelar' }).click();
              await page.waitForTimeout(300);
              entry.reauthOverSheet.kept = (await sheet.getByLabel('Descripción', { exact: true }).inputValue()) === 'Texto que no debe perderse';
              entry.reauthOverSheet.message = (await page.getByRole('alert').allTextContents()).join(' | ').slice(0, 160);
              // Eliminar → confirmación → (bloqueado) → modal sobre la confirmación → cancelar.
              await sheet.getByRole('button', { name: 'Cancelar' }).click();
              await sheet.getByRole('button', { name: 'Eliminar' }).click();
              const confirm = page.getByRole('alertdialog');
              await confirm.getByRole('button', { name: 'Eliminar' }).click();
              await page.getByRole('dialog', { name: /Confirma tu contraseña/ }).waitFor({ timeout: 5000 });
              await page.getByLabel('Contraseña', { exact: true }).fill('y');
              entry.reauthOverConfirm = { typedInModal: (await page.getByLabel('Contraseña', { exact: true }).inputValue()) === 'y' };
              await page.getByRole('dialog', { name: /Confirma tu contraseña/ }).getByRole('button', { name: 'Cancelar' }).click();
              await confirm.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
              entry.reauthOverConfirm.message = (await confirm.getByRole('alert').allTextContents()).join(' | ').slice(0, 160);
              entry.reauthOverConfirm.confirmStillOpen = await confirm.isVisible();
              await page.screenshot({ path: join(OUT, 'movimientos-eliminar-cancelado.png') });
            }
            // Detalle bloqueado (rendimiento): motivo visible.
            await page.goto(BASE + '/movements?range=last_3_months&kind=interest', { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: /ver detalle/ }).first().click();
            entry.lockedReason = (await page.getByRole('dialog').getByText(/No se puede editar/).textContent())?.trim();
          }
          report.phases.only.movements.push(entry);
          await ctx.close();
        }
      }
    }

    if (ONLY.includes('form')) {
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const page = await open(ctx, '/');
          await page.getByRole('button', { name: 'Registrar movimiento' }).click();
          const dialog = page.getByRole('dialog', { name: 'Registrar movimiento' });
          await dialog.waitFor();
          const entry = { viewport: vp.name, theme, types: {} };
          for (const t of ['Compra con tarjeta', 'Gasto de débito', 'Depósito', 'Traspaso', 'Pago de tarjeta']) {
            await dialog.getByText(t, { exact: true }).click();
            await page.waitForTimeout(250);
            const slug = t.toLowerCase().replace(/\s+/g, '-').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            // Guardar vacío → errores asociados a cada campo.
            await dialog.locator('button[type="submit"]').click();
            await page.waitForTimeout(150);
            entry.types[t] = {
              fieldErrors: await dialog.locator('[aria-invalid="true"]').count(),
              metrics: await pageMetrics(page),
              scrollable: await dialog.evaluate((el) => el.scrollHeight > el.clientHeight),
            };
            await page.screenshot({ path: join(OUT, `form-${slug}-${vp.name}-${theme}.png`) });
          }
          if (vp.name === '1920' && theme === 'light') {
            // Compra a meses: vista previa de la cuota; guardar → modal de contraseña ENCIMA → cancelar.
            await dialog.getByText('Compra con tarjeta', { exact: true }).click();
            await dialog.getByRole('combobox', { name: 'Tarjeta', exact: true }).click();
            await page.getByRole('option').first().click();
            await dialog.getByLabel('Monto total').fill('1200');
            await dialog.getByLabel('Descripción', { exact: true }).fill('Prueba (no se guarda)');
            await dialog.getByLabel('Compra a meses').click();
            await dialog.getByLabel('Número de meses').fill('6');
            entry.installmentHint = (await dialog.getByText(/Cuota mensual/).textContent())?.trim();
            await dialog.locator('button[type="submit"]').click();
            await page.getByRole('dialog', { name: /Confirma tu contraseña/ }).waitFor({ timeout: 5000 });
            await page.getByLabel('Contraseña', { exact: true }).fill('z');
            entry.reauthOverForm = { typedInModal: (await page.getByLabel('Contraseña', { exact: true }).inputValue()) === 'z' };
            await page.screenshot({ path: join(OUT, 'form-reauth-encima.png') });
            await page.getByRole('dialog', { name: /Confirma tu contraseña/ }).getByRole('button', { name: 'Cancelar' }).click();
            await page.waitForTimeout(300);
            entry.reauthOverForm.kept = (await dialog.getByLabel('Descripción', { exact: true }).inputValue()) === 'Prueba (no se guarda)';
            entry.reauthOverForm.message = (await dialog.getByRole('alert').allTextContents()).join(' | ').slice(0, 160);
            // Pago de tarjeta: sugerencia y texto de distribución.
            await dialog.getByText('Pago de tarjeta', { exact: true }).click();
            await dialog.getByRole('combobox', { name: 'Tarjeta', exact: true }).click();
            await page.getByRole('option').first().click();
            await page.waitForLoadState('networkidle');
            await page.waitForTimeout(300);
            entry.payment = (await dialog.locator('form').innerText()).replace(/\s+/g, ' ').slice(0, 400);
            await page.screenshot({ path: join(OUT, 'form-pago-sugerencia.png') });
          }
          report.phases.only.form.push(entry);
          await ctx.close();
        }
      }
    }
    if (ONLY.includes('credit')) {
      report.phases.only.credit = [];
      // Ids reales leídos con la sesión del navegador (GET; nada se escribe).
      const probe = await newContext({ width: 1920, height: 1080 }, 'light');
      await blockWrites(probe);
      const pp = await open(probe, '/credit');
      const ids = await pp.evaluate(async () => {
        const r = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const { access_token } = await r.json();
        const H = { Authorization: `Bearer ${access_token}` };
        const ov = await (await fetch('/api/credit/cards/overview', { headers: H })).json();
        const card = ov.items.find((c) => Number(c.deuda_a_pagar) > 0) ?? ov.items[0];
        const cyc = await (await fetch(`/api/credit/cards/${card.id}/cycles?limit=100`, { headers: H })).json();
        return { card: card.id, closed: cyc.items.find((c) => c.status === 'closed')?.id };
      });
      await probe.close();
      const pages = [
        ['lista', '/credit'],
        ['archivadas', '/credit?archived=true'],
        ['detalle', `/credit/${ids.card}`],
        ['ciclos', `/credit/${ids.card}/cycles`],
        ['ciclo', `/credit/${ids.card}/cycles/${ids.closed}`],
        ['cashback', `/credit/${ids.card}/cashback`],
      ];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const entry = { viewport: vp.name, theme, pages: {} };
          for (const [name, path] of pages) {
            const page = await open(ctx, path);
            await page.waitForTimeout(300);
            entry.pages[name] = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `credito-${name}-${vp.name}-${theme}.png`), fullPage: true });
            if (vp.name === '1920' && theme === 'light') {
              if (name === 'lista') {
                await page.getByRole('button', { name: 'Nueva tarjeta' }).click();
                const d = page.getByRole('dialog', { name: 'Nueva tarjeta' });
                await d.getByRole('button', { name: 'Crear tarjeta' }).click();
                entry.newCardErrors = await d.locator('[aria-invalid="true"]').count();
                entry.newCardDialog = await pageMetrics(page);
                await page.screenshot({ path: join(OUT, 'credito-nueva-tarjeta.png') });
                await d.getByLabel('Nombre').fill('Prueba (no se guarda)');
                await d.getByRole('combobox', { name: 'Día de corte' }).click();
                await page.getByRole('option', { name: 'Día 10' }).click();
                await d.getByRole('combobox', { name: 'Día límite de pago' }).click();
                await page.getByRole('option', { name: 'Día 30' }).click();
                await d.getByRole('button', { name: 'Crear tarjeta' }).click();
                const reauth = page.getByRole('dialog', { name: /Confirma tu contraseña/ });
                await reauth.waitFor({ timeout: 5000 });
                await reauth.getByRole('button', { name: 'Cancelar' }).click();
                await d.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
                entry.reauthOverCardForm = {
                  kept: (await d.getByLabel('Nombre').inputValue()) === 'Prueba (no se guarda)',
                  message: (await d.getByRole('alert').allTextContents()).join(' | ').slice(0, 120),
                };
                await page.keyboard.press('Escape');
              }
              if (name === 'detalle') {
                await page.getByRole('button', { name: /Más acciones de/ }).click();
                await page.getByRole('menuitem', { name: 'Archivar tarjeta' }).click();
                const a = page.getByRole('alertdialog');
                entry.archiveWithDebt = (await a.innerText()).replace(/\s+/g, ' ').slice(0, 200);
                await page.screenshot({ path: join(OUT, 'credito-archivar-con-deuda.png') });
                await a.getByRole('button', { name: 'Entendido' }).click();
                const purchase = page.getByRole('button', { name: 'Registrar compra' });
                if (await purchase.count()) {
                  await purchase.click();
                  entry.purchaseDialog = await pageMetrics(page);
                  await page.screenshot({ path: join(OUT, 'credito-registrar-compra.png') });
                  await page.keyboard.press('Escape');
                }
              }
              if (name === 'cashback') {
                await page.getByRole('button', { name: 'Ajustar al valor real' }).click();
                const d = page.getByRole('dialog', { name: 'Ajustar al valor real del banco' });
                await d.getByLabel('Saldo real del banco').fill('1');
                entry.adjustHint = (await d.getByText(/Diferencia/).textContent())?.trim();
                await page.screenshot({ path: join(OUT, 'credito-ajuste-cashback.png') });
                await page.keyboard.press('Escape');
              }
            }
            await page.close();
          }
          report.phases.only.credit.push(entry);
          await ctx.close();
        }
      }
    }
    if (ONLY.includes('debit')) {
      report.phases.only.debit = [];
      const probe = await newContext({ width: 1920, height: 1080 }, 'light');
      await blockWrites(probe);
      const pp = await open(probe, '/debit');
      const ids = await pp.evaluate(async () => {
        const r = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const { access_token } = await r.json();
        const ov = await (await fetch('/api/debit/accounts/overview', { headers: { Authorization: `Bearer ${access_token}` } })).json();
        return {
          inv: ov.items.find((a) => a.type === 'investment')?.id,
          cash: ov.items.find((a) => a.type === 'cash')?.id,
        };
      });
      await probe.close();
      // Excedente SIMULADO solo en el navegador (dev no tiene ninguno con saldo): se
      // reescribe la respuesta GET del overview para ver el bloque; nada toca la BD.
      let simulateSub = false;
      const pages = [
        ['lista', '/debit'],
        ['archivadas', '/debit?archived=true'],
        ['detalle', `/debit/${ids.inv}`],
        ['detalle-efectivo', `/debit/${ids.cash}`],
        ['detalle-excedente', `/debit/${ids.inv}`],
      ];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/debit/accounts/overview**', async (r) => {
            if (!simulateSub) return r.fallback();
            const res = await r.fetch();
            const body = await res.json();
            for (const a of body.items) {
              if (a.id !== ids.inv) continue;
              a.excedente = { id: '00000000-0000-4000-8000-000000000000', balance: '1234.56', investment_config: null };
              a.total_balance = (Number(a.principal_balance) + 1234.56).toFixed(2);
            }
            return r.fulfill({ response: res, json: body });
          });
          const entry = { viewport: vp.name, theme, pages: {} };
          for (const [name, path] of pages) {
            simulateSub = name === 'detalle-excedente';
            const page = await open(ctx, path);
            await page.waitForTimeout(300);
            entry.pages[name] = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `debito-${name}-${vp.name}-${theme}.png`), fullPage: true });
            if (vp.name === '1920' && theme === 'light') {
              if (name === 'lista') {
                await page.getByRole('button', { name: 'Nueva cuenta' }).click();
                const d = page.getByRole('dialog', { name: 'Nueva cuenta' });
                await d.locator('label', { hasText: 'Inversión' }).click();
                await d.getByRole('button', { name: 'Crear cuenta' }).click();
                entry.newAccountErrors = await d.locator('[aria-invalid="true"]').count();
                entry.newAccountDialog = await pageMetrics(page);
                await page.screenshot({ path: join(OUT, 'debito-nueva-cuenta.png') });
                await d.getByLabel('Nombre').fill('Prueba (no se guarda)');
                await d.getByLabel('Tasa anual').fill('10');
                await d.getByRole('combobox', { name: 'Frecuencia de pago' }).click();
                await page.getByRole('option', { name: 'Diaria' }).click();
                await d.getByRole('button', { name: 'Crear cuenta' }).click();
                const reauth = page.getByRole('dialog', { name: /Confirma tu contraseña/ });
                await reauth.waitFor({ timeout: 5000 });
                await reauth.getByRole('button', { name: 'Cancelar' }).click();
                await d.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
                entry.reauthOverAccountForm = {
                  kept: (await d.getByLabel('Nombre').inputValue()) === 'Prueba (no se guarda)',
                  message: (await d.getByRole('alert').allTextContents()).join(' | ').slice(0, 120),
                };
                await page.keyboard.press('Escape');
              }
              if (name === 'detalle') {
                await page.getByRole('button', { name: /Más acciones de/ }).click();
                await page.getByRole('menuitem', { name: 'Archivar cuenta' }).click();
                const a = page.getByRole('alertdialog');
                entry.archiveWithBalance = (await a.innerText()).replace(/\s+/g, ' ').slice(0, 200);
                await a.getByRole('button', { name: 'Entendido' }).click();
                await page.getByRole('button', { name: 'Registrar depósito' }).click();
                entry.depositDialog = await pageMetrics(page);
                await page.screenshot({ path: join(OUT, 'debito-registrar-deposito.png') });
                await page.keyboard.press('Escape');
                await page.getByRole('button', { name: 'Traspaso' }).click();
                await page.screenshot({ path: join(OUT, 'debito-traspaso.png') });
                await page.keyboard.press('Escape');
                // Estado de cuenta (GET real: descarga el archivo y registra su nombre).
                await page.getByRole('button', { name: 'Exportar estado' }).click();
                const d = page.getByRole('dialog', { name: 'Exportar estado de cuenta' });
                await d.locator('label', { hasText: 'Elegir mes' }).click();
                entry.statementDialog = await pageMetrics(page);
                await page.screenshot({ path: join(OUT, 'debito-exportar-estado.png') });
                const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), d.getByRole('button', { name: 'Descargar Excel' }).click()]);
                entry.statementDownload = dl.suggestedFilename();
              }
              if (name === 'detalle-excedente') {
                await page.getByRole('button', { name: 'Configurar rendimiento del excedente' }).click();
                entry.subConfigDialog = await pageMetrics(page);
                await page.screenshot({ path: join(OUT, 'debito-config-excedente.png') });
                await page.keyboard.press('Escape');
              }
            }
            await page.close();
          }
          report.phases.only.debit.push(entry);
          await ctx.close();
        }
      }
    }
    if (ONLY.includes('c4')) {
      report.phases.only.c4 = [];
      const probe = await newContext({ width: 1920, height: 1080 }, 'light');
      await blockWrites(probe);
      const pp = await open(probe, '/credit');
      const ids = await pp.evaluate(async () => {
        const r = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const { access_token } = await r.json();
        const H = { Authorization: `Bearer ${access_token}` };
        const ov = await (await fetch('/api/credit/cards/overview', { headers: H })).json();
        const ps = await (await fetch('/api/debit/periods?limit=60', { headers: H })).json();
        return {
          card: (ov.items.find((c) => Number(c.deuda_a_pagar) > 0) ?? ov.items[0]).id,
          period: ps.items.find((p) => p.status === 'closed' && p.summary?.with_difference > 0)?.id ?? ps.items.find((p) => p.status === 'closed')?.id,
        };
      });
      await probe.close();
      const pages = [
        ['tarjeta', `/credit/${ids.card}`],
        ['corte', '/period'],
        ['corte-detalle', `/period/${ids.period}`],
        ['ajustes', '/settings'],
      ];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const entry = { viewport: vp.name, theme, pages: {} };
          for (const [name, path] of pages) {
            const page = await open(ctx, path);
            await page.waitForTimeout(300);
            entry.pages[name] = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `c4-${name}-${vp.name}-${theme}.png`), fullPage: true });
            const shoot = vp.name === '1920' || theme === 'dark';
            if (name === 'tarjeta' && shoot) {
              await page.getByRole('button', { name: 'Conciliar con el banco' }).first().click();
              const d = page.getByRole('dialog', { name: /Conciliar .* con el banco/ });
              await d.getByLabel('Saldo actual en tu banco').fill('1');
              entry.reconcilePreview = (await d.getByRole('status').first().innerText()).replace(/\s+/g, ' ');
              entry.reconcileDialog = await pageMetrics(page);
              await page.screenshot({ path: join(OUT, `c4-conciliar-${vp.name}-${theme}.png`) });
              await d.getByRole('combobox', { name: 'Motivo' }).click();
              await page.getByRole('option', { name: 'Intereses' }).click();
              await d.getByRole('button', { name: 'Registrar ajuste' }).click();
              const reauth = page.getByRole('dialog', { name: /Confirma tu contraseña/ });
              await reauth.waitFor({ timeout: 5000 });
              await reauth.getByRole('button', { name: 'Cancelar' }).click();
              await d.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
              entry.reauthOverReconcile = (await d.getByLabel('Saldo actual en tu banco').inputValue()) === '1';
              await page.keyboard.press('Escape');
            }
            if (name === 'corte' && shoot) {
              for (const b of await page.getByRole('button', { name: /^Igual al calculado/ }).all()) await b.click();
              await page.getByRole('button', { name: 'Ver diferencias' }).click();
              entry.periodStep2 = await pageMetrics(page);
              await page.screenshot({ path: join(OUT, `c4-corte-paso2-${vp.name}-${theme}.png`), fullPage: true });
            }
            if (name === 'ajustes' && shoot) {
              await page.getByRole('button', { name: /^Alertas/ }).click();
              await page.getByRole('dialog', { name: 'Alertas' }).waitFor({ timeout: 5000 });
              entry.alertsPanel = await pageMetrics(page);
              await page.screenshot({ path: join(OUT, `c4-alertas-${vp.name}-${theme}.png`) });
              await page.keyboard.press('Escape');
            }
            await page.close();
          }
          report.phases.only.c4.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 7a-2: Estadísticas (1920/1366 × claro/oscuro) ──
    if (ONLY.includes('stats')) {
      report.phases.only.stats = [];
      const month = args.month ?? '2026-10';
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const page = await open(ctx, `/stats?month=${month}`);
          try {
            await page.getByRole('heading', { name: /Gasto por categoría/ }).waitFor({ timeout: 15000 });
          } catch (e) {
            await page.screenshot({ path: join(OUT, `stats-error-${vp.name}-${theme}.png`), fullPage: true });
            report.statsError = (await page.locator('main').innerText().catch(() => '')).slice(0, 600);
            throw e;
          }
          await page.getByRole('heading', { name: 'Ingresos vs gastos' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(500);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `stats-${vp.name}-${theme}.png`), fullPage: true });
          // El contenido se desplaza dentro de <main>: capturas por tramos.
          for (const [i, frac] of [[2, 0.5], [3, 1]]) {
            await page.evaluate((f) => {
              for (const el of [document.scrollingElement, document.querySelector('main'), ...document.querySelectorAll('[data-scroll], .overflow-y-auto')]) {
                if (el && el.scrollHeight > el.clientHeight) el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
              }
            }, frac);
            await page.waitForTimeout(200);
            await page.screenshot({ path: join(OUT, `stats-${vp.name}-${theme}-${i}.png`) });
          }
          await page.evaluate(() => { for (const el of [document.scrollingElement, document.querySelector('main')]) if (el) el.scrollTop = 0; });
          if (vp.name === '1920' && theme === 'light') {
            entry.notices = (await page.getByRole('list', { name: 'Avisos de calidad de datos' }).allTextContents()).join(' | ').slice(0, 300);
            // Ver como tabla en el ranking.
            await page.getByRole('button', { name: 'Ver como tabla' }).first().click();
            entry.rankingTableRows = await page.getByRole('table').first().locator('tbody tr').count();
            await page.screenshot({ path: join(OUT, 'stats-ranking-tabla.png') });
            await page.getByRole('button', { name: 'Ver como gráfica' }).first().click();
            // Tooltip de la tendencia.
            const trend = page.getByRole('img', { name: /Gasto mensual por categoría/ });
            const box = await trend.boundingBox();
            if (box) {
              await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.6);
              await page.waitForTimeout(300);
              await page.screenshot({ path: join(OUT, 'stats-tooltip.png') });
            }
            // Selector de mes → URL.
            await page.getByRole('combobox', { name: 'Mes' }).click();
            await page.getByRole('option', { name: 'Septiembre' }).click();
            await page.waitForLoadState('networkidle');
            entry.urlAfterMonth = new URL(page.url()).search;
            // Clic en una categoría → Movimientos filtrado.
            await page.getByRole('list', { name: /Ranking de categorías/ }).getByRole('link').first().click();
            await page.waitForURL(/\/movements/);
            entry.categoryLink = new URL(page.url()).search;
          }
          report.phases.only.stats.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 8a-1: Recurrentes con datos simulados (sin escribir en dev) ──
    if (ONLY.includes('recurring')) {
      report.phases.only.recurring = [];
      const ref = (id, name) => ({ id, name, archived: false });
      const tplBase = {
        to_account: null, card: null, category: null, cashback_percentage: null, mode: 'confirm', status: 'active', paused_reason: null,
        pending_count: 0, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', interval_months: null, end_type: 'none',
        end_date: null, max_occurrences: null,
      };
      const templates = [
        { ...tplBase, id: '00000000-0000-4000-8000-000000000001', kind: 'debit_expense', account: ref('a1', 'Banco Centro'), description: 'Renta', amount: '7000.00', category: 'HOGAR_SERVICIOS', frequency: 'monthly', start_date: '2026-01-01', next_dates: ['2026-12-01', '2027-01-01', '2027-02-01'], pending_count: 1 },
        { ...tplBase, id: '00000000-0000-4000-8000-000000000002', kind: 'debit_expense', account: ref('a1', 'Banco Centro'), description: 'Luz (CFE)', amount: null, category: 'HOGAR_SERVICIOS', frequency: 'bimonthly', start_date: '2026-01-31', next_dates: ['2027-01-31', '2027-03-31', '2027-05-31'] },
        { ...tplBase, id: '00000000-0000-4000-8000-000000000003', kind: 'credit_purchase', account: null, card: ref('c1', 'Banco Sur'), description: 'Streaming', amount: '199.00', category: 'SUSCRIPCIONES', cashback_percentage: '5.00', mode: 'auto', frequency: 'monthly', start_date: '2026-03-12', next_dates: ['2026-12-12', '2027-01-12', '2027-02-12'] },
        { ...tplBase, id: '00000000-0000-4000-8000-000000000004', kind: 'transfer', account: ref('a1', 'Banco Centro'), to_account: ref('a2', 'Banco Norte'), description: 'Ahorro quincenal', amount: '1500.00', mode: 'auto', frequency: 'semimonthly', start_date: '2026-01-15', next_dates: ['2026-11-30', '2026-12-15', '2026-12-31'], status: 'paused', paused_reason: '"Banco Norte" se archivó' },
      ];
      const pending = [
        { id: 'o1', template_id: templates[0].id, due_date: '2026-11-25', status: 'por_confirmar', amount: null, movement_date: null, resolved_at: null, failure: null, movement: null, template: templates[0] },
        { id: 'o2', template_id: templates[1].id, due_date: '2026-11-30', status: 'por_confirmar', amount: null, movement_date: null, resolved_at: null, failure: { code: 'INSUFFICIENT_FUNDS', message: 'Saldo insuficiente en la cuenta' }, movement: null, template: templates[1] },
      ];
      const occ = (d, st, amt) => ({ id: `h-${d}`, template_id: templates[1].id, due_date: d, status: st, amount: amt, movement_date: amt ? d : null, resolved_at: null, failure: null, movement: amt ? { source: 'debit', id: 'x' } : null });
      const detail = { ...templates[1], occurrences: [occ('2026-11-30', 'por_confirmar', null), occ('2026-09-30', 'confirmada', '512.40'), occ('2026-07-31', 'confirmada', '478.10'), occ('2026-05-31', 'omitida', null)], variable_stats: { count: 2, last: '512.40', avg_last_6: '495.25', min: '478.10', max: '512.40' } };
      async function mockRecurring(ctx) {
        await ctx.route('**/api/recurring/**', async (r) => {
          const u = new URL(r.request().url());
          const json = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
          if (u.pathname === '/api/recurring/templates') return json(templates);
          if (u.pathname === '/api/recurring/occurrences') return json({ items: pending });
          if (u.pathname === '/api/recurring/preview') return json({ dates: ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31'] });
          if (u.pathname.startsWith('/api/recurring/templates/')) return json(detail);
          return r.fallback();
        });
      }
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await mockRecurring(ctx);
          const page = await open(ctx, '/recurring');
          await page.getByRole('heading', { name: 'Plantillas' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `recurring-${vp.name}-${theme}.png`) });
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Nueva plantilla' }).click();
            await page.getByText('Próximas fechas').first().waitFor();
            await page.waitForTimeout(500);
            entry.formDialog = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `recurring-form-${theme}.png`) });
            await page.goto(BASE + '/recurring', { waitUntil: 'networkidle' });
            await page.locator('table button', { hasText: 'Luz (CFE)' }).first().click();
            await page.getByRole('heading', { name: 'Montos registrados' }).waitFor({ timeout: 8000 }).catch(async (e) => {
              await page.screenshot({ path: join(OUT, 'recurring-detail-error.png') });
              throw e;
            });
            entry.detailSheet = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `recurring-detail-${theme}.png`) });
            await page.goto(BASE + '/recurring', { waitUntil: 'networkidle' });
            await page.getByRole('list', { name: 'Ocurrencias por confirmar' }).getByRole('button', { name: 'Confirmar' }).nth(1).click();
            await page.getByRole('button', { name: 'Confirmar y registrar' }).waitFor();
            await page.waitForTimeout(300);
            entry.confirmDialog = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `recurring-confirm-${theme}.png`) });
            await page.keyboard.press('Escape');
            // Resumen con el bloque "Por confirmar".
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: /Por confirmar/ }).waitFor({ timeout: 15000 });
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `recurring-resumen-${theme}.png`) });
          }
          report.phases.only.recurring.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 9-1: Préstamos con datos simulados (sin escribir en dev) ──
    if (ONLY.includes('loans')) {
      report.phases.only.loans = [];
      // Tabla francesa con IVA (10 000 al 24 %, 12 pagos) calculada aquí solo para la maqueta.
      const sched = (() => {
        const i = 0.02, r = i * 1.16, n = 12;
        const P = Math.round(((10000 * r) / (1 - (1 + r) ** -n)) * 100) / 100;
        let B = 10000;
        return Array.from({ length: n }, (_, k) => {
          const interest = Math.round(B * i * 100) / 100, vat = Math.round(interest * 16) / 100;
          const principal = k === n - 1 ? B : Math.round((P - interest - vat) * 100) / 100;
          B = Math.round((B - principal) * 100) / 100;
          const d = new Date(Date.UTC(2026, 9 + k, 15)).toISOString().slice(0, 10);
          return { number: k + 1, due_date: d, payment: (principal + interest + vat).toFixed(2), principal: principal.toFixed(2), interest: interest.toFixed(2), vat: vat.toFixed(2), balance: B.toFixed(2), paid: k < 2 };
        });
      })();
      const base = {
        id: '20000000-0000-4000-8000-000000000001', kind: 'personal', lender: 'BBVA Personal', principal: '10000.00', annual_rate: '24.0000', term_payments: 12, frequency: 'monthly',
        vat_on_interest: true, first_payment_date: '2026-10-15', disbursement_date: '2026-09-15', account: { id: 'x', name: 'Nómina', archived: false }, register_disbursement: true,
        status: 'active', note: null, outstanding: (Number(sched[1].balance)).toFixed(2), paid_principal: (10000 - Number(sched[1].balance)).toFixed(2), paid_interest: (Number(sched[0].interest) + Number(sched[1].interest)).toFixed(2),
        paid_vat: (Number(sched[0].vat) + Number(sched[1].vat)).toFixed(2), payments_made: 2, payments_left: 10, current_payment: sched[2].payment, next_due: sched[2].due_date, last_due: sched[11].due_date,
        template_id: 't', paid_off_at: null, created_at: '2026-09-20T00:00:00Z',
      };
      const detail = { ...base, schedule: sched, payments: sched.slice(0, 2).reverse().map((r) => ({ id: `p${r.number}`, date: r.due_date, amount: r.payment, principal: r.principal, interest: r.interest, vat: r.vat, number: r.number })),
        prepayments: [{ id: 'pp', date: '2026-11-20', amount: '1500.00', mode: 'reduce_term' }], reconciliations: [{ id: 'rc', date: '2026-11-20', bank_balance: '8420.00', app_balance: '8414.11', difference: '5.89', adopted: false }] };
      const list = {
        items: [base, { ...base, id: '20000000-0000-4000-8000-000000000002', kind: 'informal', lender: 'Tía Carmen', principal: '6000.00', annual_rate: '0.0000', vat_on_interest: false, outstanding: '0.00', status: 'paid_off', paid_off_at: '2026-08-30T18:00:00Z', payments_left: 0, payments_made: 6 }],
        totals: { outstanding: base.outstanding, payment_this_month: sched[1].payment, next_due: base.next_due },
      };
      // Fase 9-2: otorgados simulados.
      const acc = { id: 'x', name: 'Nómina', archived: false };
      const givenItem = (o) => ({ id: '30000000-0000-4000-8000-000000000001', borrower: 'Primo Luis', principal: '5000.00', date: '2026-10-05', account: acc, note: 'Para el enganche del coche', status: 'active', collected: '1500.00', outstanding: '3500.00', written_off: null, collected_at: null, cancelled_at: null, created_at: '2026-10-05T00:00:00Z', collections: [{ id: 'c1', date: '2026-10-20', amount: '1500.00', account: acc }], ...o });
      const givenList = {
        items: [
          givenItem({}),
          givenItem({ id: '30000000-0000-4000-8000-000000000002', borrower: 'Hermana', principal: '1200.00', collected: '0.00', outstanding: '1200.00', collections: [], note: null }),
          givenItem({ id: '30000000-0000-4000-8000-000000000003', borrower: 'Vecino', principal: '3000.00', status: 'cancelled', collected: '800.00', outstanding: '0.00', written_off: '2200.00', cancelled_at: '2026-11-01T18:00:00Z', note: null }),
        ],
        totals: { receivable: '4700.00', active_count: 2 },
      };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/loans**', (r) => {
            const path = new URL(r.request().url()).pathname;
            const ok = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
            if (path === '/api/loans') return ok(list);
            if (path === '/api/loans/given') return ok(givenList);
            if (path === '/api/loans/preview') return ok({ schedule: sched.map((x) => ({ ...x, paid: false })), payment: sched[0].payment, total_paid: sched.reduce((a, x) => a + Number(x.payment), 0).toFixed(2), total_interest: sched.reduce((a, x) => a + Number(x.interest), 0).toFixed(2), total_vat: sched.reduce((a, x) => a + Number(x.vat), 0).toFixed(2) });
            if (path.endsWith('/prepayments')) return ok({ schedule: sched.slice(2, 10).map((x) => ({ ...x, paid: false })), outstanding: (Number(base.outstanding) - 1500).toFixed(2) });
            if (path.startsWith('/api/loans/')) return ok(detail);
            return r.fallback();
          });
          await ctx.route('**/api/summary', async (r) => {
            const res = await r.fetch();
            const body = await res.json();
            return r.fulfill({ response: res, body: JSON.stringify({ ...body, loans: { received_outstanding: base.outstanding, receivable: givenList.totals.receivable } }) });
          });
          const page = await open(ctx, '/loans');
          await page.getByRole('list', { name: 'Préstamos activos' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `loans-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Nuevo préstamo' }).click();
            const dlg = page.getByRole('dialog');
            await dlg.getByLabel('¿Quién te prestó?').fill('BBVA');
            await dlg.getByLabel('Monto prestado').fill('10000');
            await dlg.getByLabel('Tasa anual (%)').fill('24');
            await dlg.getByLabel('Número de pagos').fill('12');
            await dlg.getByLabel('Fecha del primer pago').fill('2026-12-15');
            await dlg.getByText('Cuota', { exact: true }).waitFor({ timeout: 8000 });
            entry.form = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `loans-form-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + `/loans/${base.id}`, { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Tabla de amortización' }).waitFor({ timeout: 15000 });
            entry.detail = await pageMetrics(page);
            entry.detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `loans-detail-${theme}.png`), fullPage: true });
            await page.getByRole('button', { name: 'Abono a capital' }).click();
            await page.getByRole('dialog').getByLabel('Monto').fill('1500');
            await page.getByRole('dialog').getByText('Con el abono').waitFor({ timeout: 8000 });
            entry.prepay = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `loans-prepay-${theme}.png`) });
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByText(/Préstamos: .* pendientes/).waitFor({ timeout: 15000 });
            await page.screenshot({ path: join(OUT, `loans-resumen-${theme}.png`) });
            // Fase 9-2: otorgados, cancelar (confirmación) y crédito en el "¿y si…?" (GET con datos de dev).
            await page.goto(BASE + '/loans?tab=given', { waitUntil: 'networkidle' });
            await page.getByRole('list', { name: 'Préstamos otorgados activos' }).waitFor({ timeout: 15000 });
            entry.given = await pageMetrics(page);
            entry.givenOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `loans-given-${theme}.png`), fullPage: true });
            await page.getByRole('button', { name: 'Más acciones de Primo Luis' }).click();
            await page.getByRole('menuitem', { name: 'Cancelar préstamo' }).click();
            await page.getByRole('alertdialog').waitFor({ timeout: 8000 });
            await page.waitForTimeout(400);
            entry.cancel = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `loans-cancel-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/projection?horizon=12', { waitUntil: 'networkidle' });
            await page.getByLabel('Precio de contado').waitFor({ timeout: 20000 });
            await page.getByLabel('Precio de contado').fill('350000');
            await page.locator('#sim-credit').click();
            await page.getByLabel('Enganche', { exact: true }).fill('70000');
            await page.getByLabel('Tasa anual (%)').fill('13.5');
            await page.getByLabel('Número de pagos').fill('48');
            await page.getByRole('button', { name: 'Simular' }).click();
            await page.getByText(/Crédito: \d+ pagos/).waitFor({ timeout: 15000 });
            await page.getByRole('region', { name: 'Resultado de la simulación' }).scrollIntoViewIfNeeded();
            await page.locator('select').filter({ hasText: 'Crédito' }).selectOption('credit');
            await page.waitForTimeout(300);
            entry.credit = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `loans-credit-sim-${theme}.png`) });
          }
          report.phases.only.loans.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 10a-1.1: "Servidor" en Ajustes y franja según environment del health ──
    if (ONLY.includes('server')) {
      report.phases.only.server = [];
      const cases = [
        { name: 'dev-real', health: null },
        { name: 'prod', health: { status: 'ok', version: '1.19.1', environment: 'prod' } },
        { name: 'api-anterior', health: { status: 'ok', version: '1.19.0' } },
        { name: 'sin-conexion', health: 'abort' },
      ];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          for (const c of cases) {
            if (vp.name !== '1920' && c.name !== 'dev-real') continue;
            const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
            await blockWrites(ctx);
            if (c.health) {
              await ctx.route('**/api/health', (r) =>
                c.health === 'abort' ? r.abort('internetdisconnected') : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(c.health) }),
              );
            }
            const page = await open(ctx, '/settings');
            await page.getByRole('heading', { name: 'Servidor' }).waitFor({ timeout: 15000 });
            await page.waitForTimeout(c.health === 'abort' ? 800 : 400);
            const section = page.getByRole('region', { name: 'Servidor' });
            const entry = {
              viewport: vp.name, theme, case: c.name,
              text: (await section.innerText()).replace(/\s+/g, ' '),
              banner: await page.getByRole('note', { name: 'Entorno de desarrollo' }).isVisible().catch(() => false),
              horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
              ...(await pageMetrics(page)),
            };
            await section.scrollIntoViewIfNeeded();
            await page.screenshot({ path: join(OUT, `server-${c.name}-${vp.name}-${theme}.png`) });
            report.phases.only.server.push(entry);
            await ctx.close();
          }
        }
      }
    }
    // ── Fase 10a-1: inversiones a plazo con datos simulados (escrituras bloqueadas) ──
    if (ONLY.includes('investments')) {
      report.phases.only.investments = [];
      const acc = { id: 'x', name: 'Nómina', archived: false };
      const est = (o) => ({ days_total: 28, days_elapsed: 14, gross_interest: '777.78', isr: '62.41', isr_segments: [{ year: 2026, days: 17, rate: '0.9000', amount: '41.92', assumed: false }, { year: 2027, days: 11, rate: '0.6800', amount: '20.49', assumed: false }], net_interest: '715.37', expected_total: '100715.37', accrued_gross: '388.89', accrued_isr: '34.52', accrued_net: '354.37', ...o });
      const inv = (o) => ({ id: '40000000-0000-4000-8000-000000000001', institution: 'Banco Plazo', name: 'Pagaré 28 días', type: 'AL_VENCIMIENTO', amount: '100000.00', titles: null, face_value: null, annual_rate: '10.0000', day_basis: 360, start_date: '2026-11-13', maturity_date: '2026-12-11', days_to_maturity: 14, source_account: acc, outflow_recorded: true, status: 'active', overdue: false, isr_rates_applied: [], estimate: est({}), closed_at: null, received_amount: null, payout_account: null, result: null, renewed_from_id: null, renewed_to_id: null, has_movements: true, note: null, created_at: '2026-11-13T00:00:00Z', ...o });
      const items = [
        inv({ id: '40000000-0000-4000-8000-000000000002', institution: 'Cetesdirecto', name: null, type: 'DESCUENTO', titles: 1000, face_value: '10.0000', amount: '9945.85', annual_rate: '7.0000', start_date: '2026-10-22', maturity_date: '2026-11-19', days_to_maturity: -8, overdue: true, estimate: est({ gross_interest: '54.15', isr: '6.87', isr_segments: [{ year: 2026, days: 28, rate: '0.9000', amount: '6.87', assumed: false }], net_interest: '47.28', expected_total: '9993.13', days_elapsed: 28, accrued_net: '47.28' }) }),
        inv({}),
        inv({ id: '40000000-0000-4000-8000-000000000003', institution: 'SOFIPO Ahorro Plus con nombre largo', name: 'Plazo fijo 90 días', day_basis: 365, amount: '250000.00', maturity_date: '2027-02-10', days_to_maturity: 75, estimate: est({ days_total: 90, days_elapsed: 15 }) }),
        inv({ id: '40000000-0000-4000-8000-000000000004', institution: 'SOFIPO', name: null, status: 'withdrawn', closed_at: '2026-11-10', received_amount: '19800.00', amount: '20000.00', result: '-200.00', payout_account: acc }),
        inv({ id: '40000000-0000-4000-8000-000000000005', institution: 'Banco Plazo', name: null, status: 'matured', closed_at: '2026-10-29', received_amount: '50354.37', amount: '50000.00', result: '354.37', payout_account: acc, renewed_to_id: '40000000-0000-4000-8000-000000000001' }),
      ];
      const list = { items, totals: { term: '359945.85', accrued_net_estimate: '756.02', active_count: 3, overdue_count: 1 } };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/investments**', (r) => {
            const path = new URL(r.request().url()).pathname;
            const ok = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
            if (path === '/api/investments') return ok(list);
            if (path === '/api/investments/quote') return ok({ amount: '9945.85', suggested_price: '9945.85', isr_rates: [], estimate: items[0].estimate });
            if (path === '/api/investments/isr-rates') return ok({ items: [{ year: 2026, rate: '0.9000', updated_at: '2026-11-27T00:00:00Z' }, { year: 2027, rate: '0.6800', updated_at: '2026-11-27T00:00:00Z' }] });
            if (path.startsWith('/api/investments/')) return ok(items.find((i) => path.endsWith(i.id)) ?? items[1]);
            return r.fallback();
          });
          await ctx.route('**/api/summary', async (r) => {
            const res = await r.fetch();
            const body = await res.json();
            const available = body.liquidity?.available ?? body.debit.total_balance;
            return r.fulfill({ response: res, body: JSON.stringify({ ...body, liquidity: { available, term: list.totals.term, term_accrued_estimate: list.totals.accrued_net_estimate, non_financial: '0.00' } }) });
          });
          const page = await open(ctx, '/investments');
          await page.getByRole('list', { name: 'Inversiones activas' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `investments-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920') {
            await page.getByRole('link', { name: 'Históricas' }).click();
            await page.getByRole('list', { name: 'Inversiones cerradas' }).waitFor({ timeout: 15000 });
            entry.closed = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `investments-closed-${theme}.png`), fullPage: true });
            await page.getByRole('link', { name: 'Activas' }).click();
            await page.getByRole('button', { name: 'Nueva inversión' }).click();
            const dlg = page.getByRole('dialog');
            await dlg.getByLabel('Institución').fill('Cetesdirecto');
            await dlg.getByText('A descuento (CETES)').click();
            await dlg.getByLabel('Títulos').fill('1000');
            await dlg.getByLabel('Tasa anual').fill('7');
            await dlg.getByLabel('Vencimiento', { exact: true }).fill('2026-12-25');
            await dlg.getByText('Neto esperado').waitFor({ timeout: 8000 });
            await page.waitForTimeout(400);
            entry.form = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `investments-form-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Registrar vencimiento' }).click();
            const close = page.getByRole('dialog');
            await close.getByLabel('Monto recibido').fill('9900');
            await close.getByRole('button', { name: 'Revisar' }).click();
            await close.getByText(/Pérdida/).waitFor({ timeout: 8000 });
            await page.waitForTimeout(400);
            entry.settle = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `investments-settle-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + `/investments/${items[1].id}`, { waitUntil: 'networkidle' });
            await page.getByText('ISR 2026: 17 días al 0.90 %').waitFor({ timeout: 15000 });
            entry.detail = await pageMetrics(page);
            entry.detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `investments-detail-${theme}.png`), fullPage: true });
            await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Retención de ISR (inversiones)' }).waitFor({ timeout: 15000 });
            await page.getByRole('heading', { name: 'Retención de ISR (inversiones)' }).scrollIntoViewIfNeeded();
            entry.settings = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `investments-settings-${theme}.png`) });
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByText(/a plazo \$359,945.85/).waitFor({ timeout: 15000 });
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `investments-resumen-${theme}.png`) });
          }
          report.phases.only.investments.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 10a-2: inmuebles y patrimonio total con datos simulados (escrituras bloqueadas) ──
    if (ONLY.includes('properties')) {
      report.phases.only.properties = [];
      const acc = { id: 'x', name: 'Nómina', archived: false };
      const contract = { id: '50000000-0000-4000-8000-0000000000c1', property_id: '50000000-0000-4000-8000-000000000001', tenant: 'Ana López', amount: '8000.00', payment_day: 5, account: acc, start_date: '2026-01-01', end_date: '2026-12-31', status: 'active', ended_at: null, template_id: 't1', note: null, deposit: { amount: '8000.00', received_at: '2026-01-02', received: '8000.00', settled_at: null, returned: null, retained: null, held: '8000.00' } };
      const prop = (o) => ({ id: '50000000-0000-4000-8000-000000000001', name: 'Depa Narvarte', type: 'departamento', location: 'Narvarte Poniente, CDMX', purchase_date: '2025-06-01', purchase_price: '1400000.00', purchase_outflow: '280000.00', purchase_account: acc, status: 'active', sold_at: null, sale_price: null, sale_account: null, gain: null, current_value: '1500000.00', current_value_date: '2026-06-01', loans_outstanding: '900000.00', equity: '600000.00', active_contract: contract, deposits_held: '8000.00', has_history: true, note: null, created_at: '2025-06-01T00:00:00Z', ...o });
      const items = [prop({}), prop({ id: '50000000-0000-4000-8000-000000000002', name: 'Terreno en Valle de Bravo con nombre largo', type: 'terreno', location: null, purchase_outflow: null, purchase_account: null, current_value: '450000.00', loans_outstanding: '0.00', equity: '450000.00', active_contract: null, deposits_held: '0.00' }), prop({ id: '50000000-0000-4000-8000-000000000003', name: 'Local Centro', type: 'local', status: 'sold', sold_at: '2026-10-15', sale_price: '1700000.00', gain: '300000.00', active_contract: null, deposits_held: '0.00', loans_outstanding: '0.00' })];
      const list = { items, totals: { value: '1950000.00', loans_outstanding: '900000.00', equity: '1050000.00', deposits_held: '8000.00', active_count: 2 } };
      const rents = Array.from({ length: 11 }, (_, k) => ({ contract_id: contract.id, template_id: 't1', due_date: `2026-${String(11 - k).padStart(2, '0')}-05`, status: k === 0 ? 'por_confirmar' : 'confirmada', amount: k === 0 ? null : '8000.00', movement_date: k === 0 ? null : `2026-${String(11 - k).padStart(2, '0')}-05` }));
      const detail = {
        property: items[0],
        valuations: [
          { id: 'v1', date: '2025-06-01', value: '1400000.00', source: 'appraisal', note: null, is_initial: true },
          { id: 'v2', date: '2025-12-01', value: '1450000.00', source: 'own_estimate', note: 'Comparables de la colonia', is_initial: false },
          { id: 'v3', date: '2026-06-01', value: '1500000.00', source: 'appraisal', note: 'Avalúo del banco', is_initial: false },
        ],
        loans: [{ id: 'l1', name: 'Banco Hipotecario', status: 'active', outstanding: '900000.00' }],
        contracts: [contract],
        rents,
        expenses: [
          { source: 'debit', id: 'e1', date: '2026-09-10', description: 'Mantenimiento', amount: '5000.00', category: 'HOGAR_SERVICIOS' },
          { source: 'credit', id: 'e2', date: '2026-03-10', description: 'Predial 2026', amount: '7000.00', category: 'HOGAR_SERVICIOS' },
        ],
        profitability: { from: '2025-12-01', to: '2026-11-30', days: 365, rents: '96000.00', expenses: '12000.00', net: '84000.00', annual_yield: '5.60' },
      };
      const nw = { current: { total: '1171000.00', available: '58000.00', term: '100000.00', receivable: '2000.00', properties: '1950000.00', loans_received: '900000.00', cards: '31000.00', deposits_held: '8000.00' }, points: [{ month: '2026-10', date: '2026-10-01', net_worth: null, live: false }, { month: '2026-11', date: '2026-11-01', net_worth: null, live: false }, { month: '2026-12', date: '2026-12-01', net_worth: '1160000.00', live: false }, { month: '2026-12', date: '2026-12-10', net_worth: '1171000.00', live: true }] };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/properties**', (r) => {
            const path = new URL(r.request().url()).pathname;
            const ok = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
            if (path === '/api/properties') return ok(list);
            if (path.startsWith('/api/properties/')) return ok(detail);
            return r.fallback();
          });
          await ctx.route('**/api/summary/net-worth', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(nw) }));
          const page = await open(ctx, '/investments?tab=properties');
          await page.getByRole('heading', { name: 'Resumen de inmuebles' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `properties-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920' || vp.name === '1366') {
            await page.goto(BASE + `/investments/properties/${items[0].id}`, { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Valor y capital' }).waitFor({ timeout: 15000 });
            await page.waitForTimeout(400);
            entry.detail = await pageMetrics(page);
            entry.detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `properties-detail-${vp.name}-${theme}.png`), fullPage: true });
          }
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Ver como tabla' }).click();
            await page.waitForTimeout(200);
            entry.valuationsTable = await pageMetrics(page);
            await page.getByRole('button', { name: 'Devolver depósito' }).click();
            const ret = page.getByRole('dialog');
            await ret.getByLabel('Monto que devuelves').fill('5000');
            await ret.getByRole('button', { name: 'Revisar' }).click();
            await ret.getByText(/Retenido/).waitFor({ timeout: 8000 });
            await page.waitForTimeout(300);
            entry.returnDeposit = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `properties-return-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: `Más acciones de ${items[0].name}` }).click();
            await page.getByRole('menuitem', { name: 'Marcar vendido' }).click();
            const sell = page.getByRole('dialog');
            await sell.getByLabel('Precio de venta').fill('1700000');
            await sell.getByRole('combobox', { name: 'Cuenta destino' }).click();
            await page.getByRole('option').first().click();
            await sell.getByRole('button', { name: 'Revisar' }).click();
            await sell.getByText(/Ganancia informativa/).waitFor({ timeout: 8000 });
            await page.waitForTimeout(300);
            entry.sell = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `properties-sell-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/investments?tab=properties', { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: 'Nuevo inmueble' }).click();
            await page.getByRole('dialog').getByText('Avalúo inicial').waitFor({ timeout: 8000 });
            await page.waitForTimeout(300);
            entry.form = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `properties-form-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Patrimonio total' }).waitFor({ timeout: 15000 });
            await page.getByRole('heading', { name: 'Patrimonio total' }).scrollIntoViewIfNeeded();
            await page.waitForTimeout(300);
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `properties-resumen-${theme}.png`) });
            await page.getByRole('button', { name: 'Ver evolución' }).click();
            await page.waitForTimeout(200);
            entry.evolution = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `properties-evolution-${theme}.png`) });
          }
          report.phases.only.properties.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 10b: bolsa (datos simulados; escrituras bloqueadas) ──
    if (ONLY.includes('brokers')) {
      report.phases.only.brokers = [];
      const B1 = '60000000-0000-4000-8000-0000000000b1';
      const B2 = '60000000-0000-4000-8000-0000000000b2';
      const WALMEX = { id: 'i1', ticker: 'WALMEX*', name: 'Hiper Norte de México', type: 'stock', market: 'BMV' };
      const FUNO = { id: 'i2', ticker: 'FUNO11', name: null, type: 'fibra', market: 'BMV' };
      const IVV = { id: 'i3', ticker: 'IVVPESO', name: 'iShares S&P 500 en pesos con nombre largo', type: 'etf', market: 'BMV' };
      const price = (id, p, d = '2026-11-27') => ({ id: `p-${id}`, instrument_id: id, date: d, price: p, source: 'manual' });
      const broker = (o) => ({ id: B1, name: 'Casa de bolsa principal', archived: false, note: null, cash: '2741.36', positions_value: '27975.00', total: '30716.36', dividends_pending: '300.00', realized_gain: '96.14', unrealized_gain: '1820.21', last_trade: { date: '2026-11-04', commission: '1.95', vat: '0.312' }, last_used_at: '2026-11-04T18:00:00.000Z', has_history: true, ...o });
      const items = [broker({}), broker({ id: B2, name: 'Otra casa', cash: '10000.00', positions_value: '0.00', total: '10000.00', dividends_pending: '0.00', realized_gain: '0.00', unrealized_gain: '0.00', last_trade: null, last_used_at: null })];
      const positions = [
        { broker_id: B1, instrument: WALMEX, titles: '15', avg_cost: '110.319', cost_basis: '1654.79', last_price: price('i1', '125'), priced: true, market_value: '1875.00', unrealized_gain: '220.21', realized_gain: '96.14' },
        { broker_id: B1, instrument: IVV, titles: '0.523456', avg_cost: '48000.5', cost_basis: '25125.42', last_price: price('i3', '49925.75'), priced: true, market_value: '26134.00', unrealized_gain: '1008.58', realized_gain: '0.00' },
        { broker_id: B1, instrument: FUNO, titles: '2', avg_cost: '50', cost_basis: '100.00', last_price: null, priced: false, market_value: '100.00', unrealized_gain: null, realized_gain: '0.00' },
      ];
      const list = {
        items, positions,
        instruments: [WALMEX, FUNO, IVV].map((i) => ({
          ...i, last_price: positions.find((p) => p.instrument.id === i.id).last_price, has_history: true,
          // Fase 10b-1: dividendos esperados.
          ...(i.id === 'i1' ? { pays_dividends: true, dividend_months: [3, 9], dividend_day: 15, dividend_per_share: '2.5' } : { pays_dividends: false, dividend_months: [], dividend_day: 15, dividend_per_share: null }),
        })),
        totals: { cash: '12741.36', positions_value: '27975.00', total: '40716.36', dividends_pending: '300.00', realized_gain: '96.14', unrealized_gain: '1820.21', oldest_price_date: '2026-11-27', unpriced_count: 1 },
        provider: { id: 'manual', active: false, last_run: null },
        expected_dividends: {
          pending: [
            { key: `${B1}:i1:2026-11`, broker: { id: B1, name: 'Casa de bolsa principal' }, instrument: WALMEX, month: '2026-11', due_date: '2026-11-15', titles: '15', per_share: '2.5', estimated: '37.50', due: true },
            { key: `${B2}:i3:2026-11`, broker: { id: B2, name: 'Otra casa' }, instrument: IVV, month: '2026-11', due_date: '2026-11-30', titles: '0.523456', per_share: '12.345678', estimated: '6.46', due: true },
          ],
          upcoming: [{ key: `${B1}:i1:2027-01`, broker: { id: B1, name: 'Casa de bolsa principal' }, instrument: WALMEX, month: '2027-01', due_date: '2027-01-15', titles: '15', per_share: '2.5', estimated: '37.50', due: false }],
        },
      };
      const trade = (id, side, ins, titles, p, c, v, total, gain = null) => ({ id, broker_id: B1, instrument: ins, side, date: '2026-11-04', titles, price: p, commission: c, vat: v, opening: false, total, realized_gain: gain, note: null, created_at: '' });
      const detail = {
        broker: items[0], positions,
        trades: [trade('t3', 'sell', WALMEX, '5', '130', '1.95', '0.312', '647.74', '96.14'), trade('t2', 'buy', WALMEX, '10', '120', '3', '0.48', '1203.48'), trade('t1', 'buy', WALMEX, '10', '100', '2.5', '0.4', '1002.90')],
        dividends: [{ id: 'd1', broker_id: B1, instrument: WALMEX, date: '2026-11-04', gross: '333.33', withheld: '33.33', net: '300.00', note: null, created_at: '' }],
        cash_movements: [
          { id: 'm2', broker_id: B1, kind: 'withdrawal', date: '2026-11-05', amount: '1000.00', yield_part: '300.00', capital_part: '700.00', account: { id: 'x', name: 'Nómina', archived: false }, operation_id: 'op2', note: null, created_at: '' },
          { id: 'm1', broker_id: B1, kind: 'deposit', date: '2026-11-01', amount: '5000.00', yield_part: '0.00', capital_part: '5000.00', account: { id: 'x', name: 'Nómina', archived: false }, operation_id: 'op1', note: null, created_at: '' },
        ],
        prices: [price('i1', '125'), price('i3', '49925.75')],
      };
      const nw = { current: { total: '1199716.36', available: '58000.00', term: '100000.00', receivable: '2000.00', properties: '1950000.00', loans_received: '900000.00', cards: '31000.00', deposits_held: '8000.00', liquidity_net: '27000.00', broker_cash: '12741.36', stocks: '27975.00', stocks_price_date: '2026-11-27', stocks_unpriced: 1 }, points: [{ month: '2026-11', date: '2026-11-01', net_worth: null, live: false }, { month: '2026-12', date: '2026-12-01', net_worth: '1160000.00', live: false }, { month: '2026-12', date: '2026-12-10', net_worth: '1199716.36', live: true }] };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/brokers**', (r) => {
            const path = new URL(r.request().url()).pathname;
            const ok = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
            if (path === '/api/brokers') return ok(list);
            if (path.startsWith('/api/brokers/')) return ok(detail);
            return r.fallback();
          });
          await ctx.route('**/api/summary/net-worth', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(nw) }));
          const page = await open(ctx, '/investments?tab=brokers');
          await page.getByRole('heading', { name: 'Resumen de la bolsa' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `brokers-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920' || vp.name === '1366') {
            await page.goto(BASE + `/investments/brokers/${B1}`, { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Operaciones' }).waitFor({ timeout: 15000 });
            await page.waitForTimeout(400);
            entry.detail = await pageMetrics(page);
            entry.detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `brokers-detail-${vp.name}-${theme}.png`), fullPage: true });
          }
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Retirar' }).click();
            const w = page.getByRole('dialog');
            await w.getByLabel('Monto').fill('1000');
            await page.waitForTimeout(300);
            entry.withdraw = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `brokers-withdraw-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Comprar' }).click();
            const t = page.getByRole('dialog');
            await t.getByLabel('Títulos').fill('10');
            await t.getByLabel('Precio por título').fill('100');
            await page.waitForTimeout(300);
            entry.trade = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `brokers-trade-${theme}.png`) });
            await page.keyboard.press('Escape');
            // Fase 10b-1: confirmar un dividendo esperado y editar la emisora ("Paga dividendos").
            await page.getByRole('button', { name: 'Confirmar', exact: true }).first().click();
            await page.getByRole('dialog').getByLabel('Neto recibido').waitFor({ timeout: 10000 });
            await page.waitForTimeout(300);
            entry.dividendConfirm = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `brokers-dividend-confirm-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/investments?tab=brokers', { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: 'Editar WALMEX*' }).click();
            await page.getByRole('dialog').getByRole('checkbox', { name: /Paga dividendos/ }).waitFor({ timeout: 10000 });
            await page.getByRole('dialog').getByRole('group', { name: 'Meses de pago' }).waitFor({ timeout: 10000 });
            await page.waitForTimeout(300);
            entry.instrumentEdit = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `brokers-instrument-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Patrimonio total' }).waitFor({ timeout: 15000 });
            await page.getByRole('heading', { name: 'Patrimonio total' }).scrollIntoViewIfNeeded();
            await page.waitForTimeout(300);
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `brokers-resumen-${theme}.png`) });
          }
          report.phases.only.brokers.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 11-1: ingresos extra (datos simulados; escrituras bloqueadas) ──
    if (ONLY.includes('income')) {
      report.phases.only.income = [];
      const J1 = '70000000-0000-4000-8000-0000000000j1'.replace('j1', 'a1');
      const acc = { id: 'x', name: 'Nómina', archived: false };
      const exp = (id, d, a, rem, overdue = false) => ({ id, due_date: d, amount: a, remaining: rem, overdue });
      const job = (o) => ({
        id: J1, client: { id: 'c1', name: 'Despacho Uno' }, description: 'Sitio web corporativo', kind: 'service', origin: null, agreed_amount: '23200.00', invoiced: true,
        income_category: 'TRABAJO_INDEPENDIENTE', date: '2026-10-05', status: 'open', note: null, covered: '11600.00', receivable: '11600.00', written_off: null,
        received: '9533.33', income: '9000.00', vat_payable: '533.33', costs: '1500.00', net_profit: '7500.00', payments_count: 1,
        next_expected: { due_date: '2027-01-15', remaining: '11600.00', overdue: false },
        expected_payments: [exp('e1', '2026-10-15', '11600.00', '0.00'), exp('e2', '2027-01-15', '11600.00', '11600.00')],
        collected_at: null, cancelled_at: null, created_at: '2026-10-05T18:00:00.000Z', ...o,
      });
      const items = [
        job({}),
        job({ id: 'j2', description: 'Consultoría con un nombre de trabajo bastante largo para probar el ajuste', client: null, invoiced: false, agreed_amount: '12000.00', covered: '7000.00', receivable: '5000.00', received: '7000.00', income: '7000.00', vat_payable: '0.00', costs: '0.00', net_profit: '7000.00', next_expected: { due_date: '2026-11-10', remaining: '5000.00', overdue: true }, expected_payments: [exp('e3', '2026-10-10', '6000.00', '0.00'), exp('e4', '2026-11-10', '6000.00', '5000.00', true)] }),
        job({ id: 'j3', description: 'Reparación', client: null, invoiced: false, status: 'collected', agreed_amount: '5000.00', covered: '5000.00', receivable: '0.00', received: '5000.00', income: '5000.00', vat_payable: '0.00', costs: '0.00', net_profit: '5000.00', next_expected: null, collected_at: '2026-11-03T18:00:00.000Z' }),
        job({ id: 'j4', description: 'Logo', status: 'cancelled', written_off: '3000.00', receivable: '0.00', next_expected: null, cancelled_at: '2026-11-20T18:00:00.000Z' }),
        // Fase 11-2: ventas de artículo con origen (una abierta por cobrar y una cobrada con costo ligado).
        job({ id: 'j5', description: 'Bicicleta de montaña', kind: 'item', origin: 'Facebook Marketplace', client: null, invoiced: false, income_category: 'VENTA', agreed_amount: '2500.00', covered: '0.00', receivable: '2500.00', received: '0.00', income: '0.00', vat_payable: '0.00', costs: '0.00', net_profit: '0.00', payments_count: 0, next_expected: { due_date: '2026-12-05', remaining: '2500.00', overdue: false }, expected_payments: [exp('e5', '2026-12-05', '2500.00', '2500.00')] }),
        job({ id: 'j6', description: 'Audífonos', kind: 'item', origin: 'Mercado Libre', client: null, invoiced: false, income_category: 'VENTA', status: 'collected', agreed_amount: '800.00', covered: '800.00', receivable: '0.00', received: '800.00', income: '800.00', vat_payable: '0.00', costs: '500.00', net_profit: '300.00', next_expected: null, collected_at: '2026-11-12T18:00:00.000Z' }),
      ];
      const list = { items, totals: { receivable: '19100.00', open_count: 3, overdue_count: 1 }, origins: ['Mercado Libre', 'Facebook Marketplace', 'En persona'] };
      const detail = {
        ...items[0],
        payments: [{ id: 'p1', date: '2026-10-15', account: acc, net_amount: '9533.33', covered: '11600.00', vat_payable: '533.33', income: '9000.00', description: 'Cobro: Sitio web', breakdown: { subtotal: '10000.00', vat: '1600.00', isr_withheld: '1000.00', vat_withheld: '1066.67' }, created_at: '' }],
        cost_items: [{ id: 'd1', source: 'debit', date: '2026-10-20', description: 'Hosting anual', amount: '1500.00', category: 'HOGAR_SERVICIOS', account: { id: 'x', name: 'Nómina' } }],
      };
      const clients = { items: [{ id: 'c1', name: 'Despacho Uno', note: 'Factura a fin de mes', jobs_count: 2, open_count: 1, receivable: '11600.00', created_at: '' }] };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/jobs**', (r) => {
            const path = new URL(r.request().url()).pathname;
            const ok = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
            if (r.request().method() !== 'GET') return r.fallback();
            if (path === '/api/jobs') return ok(list);
            if (path.startsWith('/api/jobs/')) {
              const it = items.find((i) => i.id === path.split('/').pop());
              if (!it || it.id === J1) return ok(detail);
              return ok({ ...it, payments: [], cost_items: it.id === 'j6' ? [{ id: 'd9', source: 'debit', date: '2026-09-15', description: 'Audífonos para revender', amount: '500.00', category: 'TECNOLOGIA', account: { id: 'x', name: 'Nómina' } }] : [] });
            }
            return r.fallback();
          });
          await ctx.route('**/api/clients', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(clients) }));
          // Fase 11-2: Estadísticas reales de dev + desglose del extra simulado (solo lectura).
          await ctx.route('**/api/stats/month**', async (r) => {
            const res = await r.fetch();
            const json = await res.json();
            json.extra = {
              amount: '2450.00', share: '12.50',
              by_kind: [{ key: 'item', amount: '1950.00', share: '79.59' }, { key: 'service', amount: '300.00', share: '12.24' }, { key: null, amount: '200.00', share: '8.16' }],
              by_origin: [{ key: 'Facebook Marketplace', amount: '1000.00', share: '40.82' }, { key: 'Mercado Libre', amount: '950.00', share: '38.78' }, { key: '', amount: '300.00', share: '12.24' }, { key: null, amount: '200.00', share: '8.16' }],
            };
            return r.fulfill({ response: res, json });
          });
          const page = await open(ctx, '/income');
          await page.getByRole('heading', { name: 'Resumen' }).first().waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `income-${vp.name}-${theme}.png`), fullPage: true });
          // Fase 11-2: filtros por tipo y origen (la lista simulada no se filtra: solo la barra).
          await page.goto(BASE + '/income?kind=item&origin=Mercado%20Libre', { waitUntil: 'networkidle' });
          await page.getByRole('heading', { name: 'Resumen (filtrado)' }).waitFor({ timeout: 15000 });
          entry.filters = await pageMetrics(page);
          entry.filtersOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `income-filters-${vp.name}-${theme}.png`), fullPage: true });
          await page.goto(BASE + '/stats', { waitUntil: 'networkidle' });
          await page.getByRole('table', { name: 'Por origen' }).waitFor({ timeout: 15000 });
          entry.stats = await pageMetrics(page);
          entry.statsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.getByRole('table', { name: 'Por origen' }).screenshot({ path: join(OUT, `income-stats-extra-${vp.name}-${theme}.png`) });
          if (vp.name === '1920' || vp.name === '1366') {
            await page.goto(BASE + `/income/${J1}`, { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Cifras' }).waitFor({ timeout: 15000 });
            await page.waitForTimeout(400);
            entry.detail = await pageMetrics(page);
            entry.detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            await page.screenshot({ path: join(OUT, `income-detail-${vp.name}-${theme}.png`), fullPage: true });
          }
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Registrar cobro' }).first().click();
            const d = page.getByRole('dialog');
            await d.getByRole('checkbox', { name: /Con desglose de factura/ }).click();
            await d.getByRole('textbox', { name: 'Subtotal', exact: true }).fill('10000');
            await d.getByRole('textbox', { name: 'Retención de ISR', exact: true }).fill('1000');
            await d.getByRole('textbox', { name: 'Retención de IVA', exact: true }).fill('1066.67');
            await page.waitForTimeout(300);
            entry.payment = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `income-payment-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/income', { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: 'Venta rápida' }).click();
            const qd = page.getByRole('dialog');
            await qd.getByRole('textbox', { name: 'Qué vendiste', exact: true }).waitFor({ timeout: 10000 });
            await qd.getByText('Artículo', { exact: true }).click();
            await qd.getByRole('textbox', { name: 'Qué vendiste', exact: true }).fill('Audífonos inalámbricos');
            await qd.getByRole('combobox', { name: 'Origen (opcional)' }).fill('Mercado Libre');
            await page.waitForTimeout(300);
            entry.quickSale = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `income-quick-sale-${theme}.png`) });
            await page.keyboard.press('Escape');
            // Fase 11-2: detalle de una venta de artículo cobrada (corregir tipo y origen).
            await page.goto(BASE + '/income/j6', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Cifras' }).waitFor({ timeout: 15000 });
            await page.getByRole('button', { name: 'Más acciones de la venta' }).click();
            await page.getByRole('menuitem', { name: 'Corregir tipo y origen' }).click();
            await page.getByRole('dialog').waitFor({ timeout: 10000 });
            await page.waitForTimeout(300);
            entry.labels = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `income-labels-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/income?tab=clients', { waitUntil: 'networkidle' });
            await page.getByRole('list', { name: 'Clientes' }).waitFor({ timeout: 10000 });
            entry.clients = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `income-clients-${theme}.png`) });
          }
          report.phases.only.income.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 12-1: anular un pago de tarjeta, devolución de una venta e historial de alertas
    //    (datos simulados; escrituras bloqueadas). ──
    if (ONLY.includes('fase12')) {
      report.phases.only.fase12 = [];
      const acc = { id: 'x', name: 'Nómina', type: 'debit_account', archived: false };
      const mv = (o) => ({
        id: 'm1', operation_id: 'op1', source: 'debit', kind: 'card_payment', flow: 'out', date: '2026-12-02', created_at: '2026-12-02T15:00:00.000Z',
        description: 'Pago tarjeta: Oro', account: acc, counterpart: null, amount: '3000.00', signed_amount: null, category: null, categorizable: false,
        installment: null, cycle_id: null, legs: [], cashback: null, editable: false, lock_reason: 'Solo se pueden modificar depósitos y gastos',
        paid_card: { id: 'k1', name: 'Oro' }, recurring: null, property: null, broker: null, job: null, reversal: null, reversible: true, reversal_block: null, ...o,
      });
      const movements = {
        items: [
          mv({}),
          mv({ id: 'm2', operation_id: 'op2', description: 'Pago tarjeta: Platino', paid_card: { id: 'k2', name: 'Platino' }, amount: '1500.00', reversible: false, reversal: { role: 'reversed', operation_id: 'op3', date: '2026-12-02' } }),
          mv({ id: 'm3', operation_id: 'op3', flow: 'in', description: 'Anulación: Pago tarjeta: Platino', paid_card: { id: 'k2', name: 'Platino' }, amount: '1500.00', reversible: false, reversal: { role: 'reversal', operation_id: 'op2', date: '2026-12-01' } }),
          mv({ id: 'm4', operation_id: 'op4', kind: 'transfer', description: 'Transferencia a Ahorro', paid_card: null, counterpart: { id: 'y', name: 'Ahorro' }, amount: '700.00', reversible: false, reversal_block: 'Pertenece a un corte mensual cerrado: corrígelo en el corte', date: '2026-10-15' }),
          mv({ id: 'm5', operation_id: 'op5', kind: 'refund', description: 'Devolución de venta: Audífonos', paid_card: null, amount: '300.00', signed_amount: '-300.00', reversible: false, job: { id: 'j7', name: 'Audífonos' } }),
        ],
        next_cursor: null,
        totals: null,
      };
      const sale = {
        id: 'j7', client: null, description: 'Audífonos inalámbricos', kind: 'item', origin: 'Mercado Libre', agreed_amount: '800.00', invoiced: false, income_category: 'VENTA',
        date: '2026-11-12', status: 'collected', note: null, covered: '800.00', receivable: '0.00', written_off: null, received: '800.00', income: '500.00', vat_payable: '0.00',
        costs: '0.00', net_profit: '500.00', payments_count: 1, next_expected: null, expected_payments: [{ id: 'e1', due_date: '2026-11-12', amount: '800.00', remaining: '0.00', overdue: false }],
        collected_at: '2026-11-12T18:00:00.000Z', cancelled_at: null, created_at: '2026-11-12T18:00:00.000Z', refunded: '300.00', refund_state: 'partial', refundable: '500.00',
        payments: [{ id: 'p1', date: '2026-11-12', account: { id: 'x', name: 'Nómina', archived: false }, net_amount: '800.00', covered: '800.00', vat_payable: '0.00', income: '800.00', description: 'Venta: Audífonos', breakdown: null, created_at: '' }],
        refunds: [{ id: 'r1', date: '2026-12-01', account: { id: 'x', name: 'Nómina', archived: false }, amount: '300.00', income: '300.00', vat_info: '0.00', note: 'Llegó con un auricular dañado', deletable: true, created_at: '' }],
        cost_items: [],
      };
      const note = (id, title, read, type = 'dividend_due') => ({ id, type, title, message: 'Casa A: estimado $37.50. Confírmalo con el neto real.', scheduled_for: '2026-12-01T14:00:00.000Z', sent_at: null, read_at: read, reference_id: 'k', reference_type: 'broker_dividend', created_at: '2026-12-01T14:00:00.000Z' });
      const alerts = {
        count: 1,
        notifications: [note('n1', 'Cobro esperado: Sitio web corporativo', null, 'job_payment_due')],
        history: [note('h1', 'Dividendo esperado: WALMEX*', '2026-12-02T10:00:00.000Z'), note('h2', 'Hoy vence tu inversión en Cetesdirecto', '2026-11-30T10:00:00.000Z', 'term_investment_maturity'), note('h3', 'Pago de Oro en 3 días', '2026-11-28T10:00:00.000Z', 'credit_payment_reminder')],
      };
      const sizes = [...SIZES, { name: '390', width: 390, height: 844 }];
      for (const vp of sizes) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const ok = (r, b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
          await ctx.route((u) => new URL(u).pathname === '/api/movements', (r) => (r.request().method() === 'GET' ? ok(r, movements) : r.fallback()));
          await ctx.route((u) => new URL(u).pathname === '/api/jobs/j7', (r) => (r.request().method() === 'GET' ? ok(r, sale) : r.fallback()));
          await ctx.route((u) => new URL(u).pathname === '/api/notifications', (r) => (r.request().method() === 'GET' ? ok(r, alerts) : r.fallback()));
          const entry = { viewport: vp.name, theme };
          // Movimientos: marcas "Anulada"/"Anulación" y el diálogo de anular.
          const page = await open(ctx, '/movements');
          await page.getByRole('button', { name: /Pago tarjeta: Oro/ }).first().waitFor({ timeout: 20000 });
          await page.waitForTimeout(300);
          entry.movements = await pageMetrics(page);
          entry.movementsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `f12-movements-${vp.name}-${theme}.png`), fullPage: true });
          await page.getByRole('button', { name: /Pago tarjeta: Oro/ }).first().click();
          await page.getByRole('button', { name: 'Anular pago' }).click();
          await page.getByRole('alertdialog').waitFor({ timeout: 10000 });
          await page.waitForTimeout(300);
          entry.reverseDialog = await pageMetrics(page);
          await page.screenshot({ path: join(OUT, `f12-reverse-${vp.name}-${theme}.png`) });
          await page.getByRole('button', { name: 'Anular pago' }).last().click(); // escritura bloqueada → se ve el error
          await page.waitForTimeout(500);
          entry.reverseBlocked = await page.getByRole('alertdialog').getByRole('alert').count();
          await page.keyboard.press('Escape');
          // Detalle de la venta con devolución parcial y el diálogo de registrar devolución.
          // (< 768 px Ingresos extra es solo de escritorio: "Disponible en escritorio o en la app".)
          if (vp.name !== '390') {
          await page.goto(BASE + '/income/j7', { waitUntil: 'networkidle' });
          await page.getByRole('heading', { name: 'Cifras' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          entry.refundDetail = await pageMetrics(page);
          entry.refundDetailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `f12-refund-detail-${vp.name}-${theme}.png`), fullPage: true });
          await page.getByRole('button', { name: 'Registrar devolución' }).click();
          await page.getByRole('dialog').waitFor({ timeout: 10000 });
          await page.waitForTimeout(300);
          entry.refundDialog = await pageMetrics(page);
          await page.screenshot({ path: join(OUT, `f12-refund-dialog-${vp.name}-${theme}.png`) });
          await page.keyboard.press('Escape');
          }
          // Panel de alertas con el historial abierto.
          await page.goto(BASE + '/', { waitUntil: 'networkidle' });
          await page.getByRole('button', { name: /Alertas, 1 sin leer/ }).click();
          await page.getByText('Historial (3)').click();
          await page.waitForTimeout(300);
          entry.alerts = await pageMetrics(page);
          await page.screenshot({ path: join(OUT, `f12-alerts-${vp.name}-${theme}.png`) });
          report.phases.only.fase12.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 12-2: temas. Las pantallas principales (datos de dev, solo lectura) en claro y
    //    oscuro con el acento por omisión y dos más; el tema ya está puesto cuando aparece el
    //    <body> (sin destello) y la página Ajustes → Apariencia. ──
    if (ONLY.includes('themes')) {
      report.phases.only.themes = [];
      const routes = [['inicio', '/'], ['movimientos', '/movements'], ['estadisticas', '/stats'], ['inversiones', '/investments'], ['proyeccion', '/projection'], ['recurrentes', '/recurring'], ['ajustes', '/settings']]; // 12-3: + Recurrentes (Sugerencias)
      const sizes = [...SIZES, { name: '390', width: 390, height: 844 }];
      for (const vp of sizes) {
        for (const theme of ['light', 'dark']) {
          for (const accent of ['indigo', 'teal', 'amber']) {
            if (vp.name === '390' && accent !== 'indigo') continue;
            const ctx = await newContext({ width: vp.width, height: vp.height }, theme, accent);
            await ctx.addInitScript(() => {
              // Atributos del tema en el instante en que aparece el <body> (antes de pintar).
              new MutationObserver((_m, obs) => {
                if (document.body && !window.__firstPaintTheme) {
                  const r = document.documentElement;
                  window.__firstPaintTheme = [r.getAttribute('data-theme'), r.getAttribute('data-accent')];
                  obs.disconnect();
                }
              }).observe(document, { childList: true, subtree: true });
            });
            await blockWrites(ctx);
            const entry = { viewport: vp.name, theme, accent, pages: {} };
            for (const [name, path] of routes) {
              const page = await open(ctx, path);
              await page.waitForTimeout(700); // gráficas de Recharts
              entry.pages[name] = {
                ...(await pageMetrics(page)),
                firstPaint: await page.evaluate(() => window.__firstPaintTheme ?? null),
                applied: await page.evaluate(() => [document.documentElement.getAttribute('data-theme'), document.documentElement.getAttribute('data-accent')]),
              };
              await page.screenshot({ path: join(OUT, `theme-${name}-${vp.name}-${theme}-${accent}.png`), fullPage: true });
              if (name === 'ajustes' && (await page.getByRole('heading', { name: 'Apariencia' }).count()) > 0) {
                const block = page.getByRole('heading', { name: 'Apariencia' }).locator('xpath=ancestor::*[.//fieldset][1]');
                await block.scrollIntoViewIfNeeded();
                await block.screenshot({ path: join(OUT, `theme-apariencia-${vp.name}-${theme}-${accent}.png`) });
              }
              await page.close();
            }
            report.phases.only.themes.push(entry);
            await ctx.close();
          }
        }
      }
    }
    // ── Fase 8b-2: Proyección con los datos de dev (solo lectura; escrituras bloqueadas) ──
    if (ONLY.includes('projection')) {
      report.phases.only.projection = [];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          const page = await open(ctx, '/projection?horizon=12');
          await page.getByRole('heading', { name: 'Mes a mes (desglosada)' }).waitFor({ timeout: 20000 });
          await page.waitForTimeout(400);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `projection-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920') {
            await page.getByLabel('Precio de contado').fill('24000');
            await page.getByRole('button', { name: 'Simular' }).click();
            await page.getByRole('region', { name: 'Resultado de la simulación' }).waitFor({ timeout: 15000 });
            await page.getByRole('region', { name: 'Resultado de la simulación' }).scrollIntoViewIfNeeded();
            await page.waitForTimeout(300);
            entry.simulator = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `projection-sim-${theme}.png`) });
            await page.goto(BASE + '/projection?horizon=6&view=general', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Vista general' }).waitFor({ timeout: 15000 });
            entry.general = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `projection-general-${theme}.png`), fullPage: true });
          }
          report.phases.only.projection.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 8b-1: Metas con datos simulados (sin escribir en dev) ──
    if (ONLY.includes('plans')) {
      report.phases.only.plans = [];
      const sug = (o) => ({ pace: 'on_track', monthly: null, fortnightly: null, months_left: null, fortnights_left: null, estimated_month: null, avg_monthly_last3: null, ...o });
      const plan = (o) => ({ priority: 0, status: 'active', note: null, movement: null, contributions_count: 3, recurring_template_ids: [], completed_at: null, cancelled_at: null, created_at: '2026-10-01T00:00:00Z', ...o });
      const data = {
        items: [
          plan({ id: '10000000-0000-4000-8000-000000000001', kind: 'saving', name: 'Fondo de emergencia', target_amount: '60000.00', target_date: '2027-06-30', saved: '18500.00', remaining: '41500.00', pct: 30.8, suggestion: sug({ monthly: '5928.58', fortnightly: '2964.29', months_left: 7, fortnights_left: 14 }) }),
          plan({ id: '10000000-0000-4000-8000-000000000002', kind: 'purchase', name: 'Refrigerador', priority: 1, target_amount: '14999.00', target_date: '2026-11-15', saved: '9000.00', remaining: '5999.00', pct: 60, suggestion: sug({ pace: 'overdue', monthly: '5999.00', fortnightly: '5999.00', months_left: 0, fortnights_left: 0 }) }),
          plan({ id: '10000000-0000-4000-8000-000000000003', kind: 'saving', name: 'Viaje a Oaxaca', priority: 2, target_amount: '25000.00', target_date: null, saved: '4200.00', remaining: '20800.00', pct: 16.8, suggestion: sug({ pace: 'no_date', estimated_month: '2028-01', avg_monthly_last3: '1400.00' }) }),
          plan({ id: '10000000-0000-4000-8000-000000000004', kind: 'purchase', name: 'Laptop', status: 'done', target_amount: '22000.00', target_date: null, saved: '22000.00', remaining: '0.00', pct: 100, completed_at: '2026-10-28T00:00:00Z', suggestion: sug({ pace: 'reached' }), movement: { source: 'credit', id: 'x', description: 'Laptop 14"', amount: '21499.00', date: '2026-10-28' } }),
        ],
        summary: { debit_balance: '53834.77', reserved: '31700.00', available_uncommitted: '22134.77', overcommitted: false },
      };
      const detail = { ...data.items[1], contributions: [
        { id: 'c1', date: '2026-10-30', amount: '3000.00', note: null, recurring: { template_id: 't', occurrence_id: 'o' }, created_at: '' },
        { id: 'c2', date: '2026-10-15', amount: '-1000.00', note: 'Imprevisto', recurring: null, created_at: '' },
        { id: 'c3', date: '2026-10-01', amount: '7000.00', note: 'Inicio', recurring: null, created_at: '' },
      ], purchase_options: [1, 3, 6, 9, 12, 18, 24].map((n) => ({ installments: n, monthly: (14999 / n).toFixed(2), total: '14999.00' })) };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/plans**', (r) => {
            const path = new URL(r.request().url()).pathname;
            if (path === '/api/plans') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
            if (path.startsWith('/api/plans/')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
            return r.fallback();
          });
          const page = await open(ctx, '/plans');
          await page.getByRole('list', { name: 'Metas activas por prioridad' }).waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `plans-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920') {
            await page.getByRole('button', { name: 'Refrigerador', exact: true }).click();
            await page.getByRole('heading', { name: 'Contado o meses sin intereses' }).waitFor({ timeout: 8000 });
            await page.waitForTimeout(300);
            entry.detail = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `plans-detail-${theme}.png`) });
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Disponible sin comprometer' }).waitFor({ timeout: 15000 });
            await page.getByRole('heading', { name: 'Disponible sin comprometer' }).scrollIntoViewIfNeeded();
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `plans-resumen-${theme}.png`) });
          }
          report.phases.only.plans.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fase 8a-2: Presupuesto con datos simulados (sin escribir en dev) ──
    if (ONLY.includes('budget')) {
      report.phases.only.budget = [];
      const line = (o) => ({ limit_source: 'base', committed: '0.00', committed_estimated: '0.00', pct_with_committed: o.pct_used, ...o });
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date()).slice(0, 7);
      const budget = {
        month, current_month: month, editable: true, has_limits: true,
        global: line({ key: 'GLOBAL', limit: '25000.00', base_limit: '25000.00', spent: '21310.40', committed: '7650.01', committed_estimated: '450.01', available: '3689.60', pct_used: 85.2, pct_with_committed: 115.8, status: 'near' }),
        categories: [
          line({ key: 'TRANSPORTE', limit: '4000.00', base_limit: '4000.00', spent: '4807.80', available: '-807.80', pct_used: 120.2, status: 'over' }),
          line({ key: 'HOGAR_SERVICIOS', limit: '3500.00', base_limit: '3500.00', spent: '3450.65', committed: '7450.01', committed_estimated: '450.01', available: '49.35', pct_used: 98.6, pct_with_committed: 311.5, status: 'near' }),
          line({ key: 'SUPERMERCADO', limit: '3000.00', limit_source: 'month', base_limit: '3500.00', spent: '3000.00', available: '0.00', pct_used: 100, status: 'reached' }),
          line({ key: 'RESTAURANTES_CAFES', limit: '2500.00', base_limit: '2500.00', spent: '980.20', committed: '199.00', available: '1519.80', pct_used: 39.2, pct_with_committed: 47.2, status: 'ok' }),
        ],
        unlimited: [{ key: 'NONE', spent: '5270.67', committed: '0.00' }, { key: 'ROPA_CALZADO', spent: '1966.60', committed: '0.00' }],
        committed_items: [
          { template_id: 'a', description: 'Streaming', category: 'RESTAURANTES_CAFES', date: `${month}-27`, amount: '199.00', estimated: false },
          { template_id: 'b', description: 'Luz (CFE)', category: 'HOGAR_SERVICIOS', date: `${month}-28`, amount: '450.01', estimated: true },
          { template_id: 'c', description: 'Renta', category: 'HOGAR_SERVICIOS', date: `${month}-28`, amount: '7000.00', estimated: false },
          { template_id: 'd', description: 'Agua', category: 'OTROS', date: `${month}-29`, amount: null, estimated: true },
        ],
        unestimated: [{ template_id: 'd', description: 'Agua', category: 'OTROS' }],
      };
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/budget**', (r) =>
            new URL(r.request().url()).pathname === '/api/budget'
              ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(budget) })
              : r.fallback(),
          );
          const page = await open(ctx, '/budget');
          await page.getByRole('table').waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `budget-${vp.name}-${theme}.png`), fullPage: true });
          if (vp.name === '1920') {
            await page.getByRole('button', { name: /^Ajustar / }).first().click();
            await page.getByRole('button', { name: 'Guardar ajuste' }).waitFor();
            await page.waitForTimeout(300);
            entry.adjustDialog = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `budget-adjust-${theme}.png`) });
            await page.goto(BASE + '/', { waitUntil: 'networkidle' });
            await page.getByRole('heading', { name: 'Presupuesto del mes' }).waitFor({ timeout: 15000 });
            await page.getByRole('heading', { name: 'Presupuesto del mes' }).scrollIntoViewIfNeeded();
            entry.resumen = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `budget-resumen-${theme}.png`) });
          }
          report.phases.only.budget.push(entry);
          await ctx.close();
        }
      }
    }
    // ── Fix C1: Ajustes → "Errores de la app" con datos simulados ──
    if (ONLY.includes('clienterrors')) {
      report.phases.only.clienterrors = [];
      const item = (i, over = {}) => ({
        id: `e${i}`, client_id: `c${i}`, occurred_at: '2026-11-26T16:01:17.128Z', received_at: '2026-11-26T16:05:00.000Z',
        message: 'Rendered more hooks than during the previous render.', stack: 'updateRef@1:670354\nCardDetailScreen@1:1505746\nrenderWithHooks@1:665220',
        component_stack: '\n    at CardDetailScreen\n    at WrappedScreenComponent', screen: '(app)/credit/[cardId]', app_version: '1.8.0',
        platform: 'android', fatal: true, source: 'global', ...over,
      });
      const items = [
        item(1),
        item(2, { fatal: false, source: 'test', message: 'ErrorDePrueba: Error de prueba provocado desde Ajustes', stack: null, component_stack: null, screen: '(app)/settings', app_version: '1.8.1' }),
        item(3, { fatal: false, source: 'boundary', message: "TypeError: Cannot read property 'label' of undefined", screen: '(app)/index' }),
      ];
      for (const vp of SIZES) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await blockWrites(ctx);
          await ctx.route('**/api/client-errors', (r) =>
            r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items, retention_days: 90, max_per_user: 500 }) }),
          );
          const page = await open(ctx, '/settings');
          const list = page.getByRole('list', { name: 'Errores de la app' });
          await list.waitFor({ timeout: 15000 });
          await list.getByText('Ver traza').first().click();
          await page.waitForTimeout(300);
          await list.scrollIntoViewIfNeeded();
          const entry = { viewport: vp.name, theme, ...(await pageMetrics(page)) };
          entry.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          await page.screenshot({ path: join(OUT, `clienterrors-${vp.name}-${theme}.png`) });
          report.phases.only.clienterrors.push(entry);
          await ctx.close();
        }
      }
    }
    if (ONLY.includes('mobile')) {
      report.phases.only.mobile = [];
      for (const theme of ['light', 'dark']) {
        const ctx = await newContext({ width: 390, height: 844 }, theme);
        await blockWrites(ctx);
        const entry = { viewport: '390', theme, pages: {} };
        for (const [name, path] of [['resumen', '/'], ['movimientos', '/movements'], ['credito', '/credit']]) {
          const page = await open(ctx, path);
          await page.waitForTimeout(400);
          entry.pages[name] = await pageMetrics(page);
          await page.screenshot({ path: join(OUT, `movil-${name}-${theme}.png`), fullPage: true });
          if (name === 'resumen') {
            await page.getByRole('button', { name: 'Registrar movimiento' }).click();
            await page.waitForTimeout(300);
            entry.recordDialog = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `movil-registrar-${theme}.png`) });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: /^Alertas/ }).click();
            await page.waitForTimeout(300);
            entry.alertsPanel = await pageMetrics(page);
            await page.screenshot({ path: join(OUT, `movil-alertas-${theme}.png`) });
            await page.keyboard.press('Escape');
          }
          if (name === 'movimientos') {
            const first = page.locator('[data-movement-open]').first();
            if (await first.count()) {
              await first.click();
              await page.waitForTimeout(300);
              entry.detailSheet = await pageMetrics(page);
              await page.screenshot({ path: join(OUT, `movil-detalle-${theme}.png`) });
              await page.keyboard.press('Escape');
            }
          }
          await page.close();
        }
        report.phases.only.mobile.push(entry);
        await ctx.close();
      }
    }
    // ── Fase 3d: JS descargado al abrir cada ruta (contexto limpio, sin caché) ──
    if (ONLY.includes('bundle')) {
      report.phases.only.bundle = {};
      for (const path of ['/', '/credit', '/movements', '/settings']) {
        const ctx = await newContext({ width: 1920, height: 1080 }, 'light');
        const page = await open(ctx, path);
        await page.waitForTimeout(800);
        report.phases.only.bundle[path] = await page.evaluate(() => {
          const js = performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js'));
          return { files: js.length, transferKB: Math.round(js.reduce((a, r) => a + r.transferSize, 0) / 102.4) / 10, decodedKB: Math.round(js.reduce((a, r) => a + r.decodedBodySize, 0) / 102.4) / 10, recharts: js.some((r) => /AccountsChart|recharts|generateCategoricalChart|CartesianChart/i.test(r.name)) };
        });
        await ctx.close();
      }
    }
    // ── Fase 3d: auditoría previa a publicar (axe-core + CSP + métricas) ──
    if (ONLY.includes('audit')) {
      const axeSource = require('axe-core').source;
      report.phases.only.audit = [];
      const probe = await newContext({ width: 1920, height: 1080 }, 'light');
      await blockWrites(probe);
      const pp = await open(probe, '/');
      const ids = await pp.evaluate(async () => {
        const r = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const { access_token } = await r.json();
        const H = { Authorization: `Bearer ${access_token}` };
        const get = async (u) => (await fetch(u, { headers: H })).json();
        const cards = await get('/api/credit/cards/overview');
        const card = (cards.items.find((c) => Number(c.deuda_a_pagar) > 0) ?? cards.items[0]).id;
        const cycles = await get(`/api/credit/cards/${card}/cycles?limit=100`);
        const accs = await get('/api/debit/accounts/overview');
        const ps = await get('/api/debit/periods?limit=60');
        return { card, cycle: cycles.items.find((c) => c.status === 'closed')?.id, account: accs.items.find((a) => a.type === 'investment')?.id ?? accs.items[0].id, period: ps.items.find((p) => p.status === 'closed')?.id };
      });
      await probe.close();
      const routes = [
        ['resumen', '/'], ['movimientos', '/movements'], ['credito', '/credit'], ['tarjeta', `/credit/${ids.card}`],
        ['cashback', `/credit/${ids.card}/cashback`], ['ciclos', `/credit/${ids.card}/cycles`], ['ciclo', `/credit/${ids.card}/cycles/${ids.cycle}`],
        ['debito', '/debit'], ['cuenta', `/debit/${ids.account}`], ['corte', '/period'], ['corte-detalle', `/period/${ids.period}`], ['ajustes', '/settings'],
      ];
      const audit = async (page) => {
        await page.evaluate(axeSource); // por CDP: no lo bloquea la CSP de la página
        const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
        const csp = await page.evaluate(() => window.__csp ?? []);
        return {
          ...(await pageMetrics(page)),
          axe: res.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') ?? '', summary: (v.nodes[0]?.failureSummary ?? '').slice(0, 160) })),
          csp,
        };
      };
      const sizes = [{ name: '1920', width: 1920, height: 1080 }, { name: '1366', width: 1366, height: 768 }, { name: '390', width: 390, height: 844 }];
      for (const vp of sizes) {
        for (const theme of ['light', 'dark']) {
          const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
          await ctx.addInitScript(() => {
            window.__csp = [];
            document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile ?? ''}:${e.lineNumber ?? ''}`));
          });
          await blockWrites(ctx);
          const entry = { viewport: vp.name, theme, pages: {} };
          for (const [name, path] of routes) {
            const page = await open(ctx, path);
            await page.waitForTimeout(500);
            entry.pages[name] = await audit(page);
            await page.screenshot({ path: join(OUT, `audit-${name}-${vp.name}-${theme}.png`), fullPage: true });
            if (name === 'resumen') {
              await page.getByRole('button', { name: /^Alertas/ }).click();
              await page.waitForTimeout(300);
              entry.pages['panel-alertas'] = await audit(page);
              await page.keyboard.press('Escape');
              await page.getByRole('button', { name: 'Registrar movimiento' }).first().click();
              await page.waitForTimeout(300);
              entry.pages['dialogo-registrar'] = await audit(page);
              await page.keyboard.press('Escape');
            }
            await page.close();
          }
          report.phases.only.audit.push(entry);
          await ctx.close();
        }
        // Login (sesión cerrada) en cada tamaño.
        for (const theme of ['light', 'dark']) {
          const anon = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
          await anon.addInitScript((t) => { try { localStorage.setItem('fz-theme', t); } catch {} window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); }, theme);
          const page = await anon.newPage();
          page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) report.console.push({ type: m.type(), text: m.text().slice(0, 300) }); });
          await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
          report.phases.only.audit.push({ viewport: vp.name, theme, pages: { login: await audit(page) } });
          await page.screenshot({ path: join(OUT, `audit-login-${vp.name}-${theme}.png`) });
          await anon.close();
        }
      }
    }
    report.phases.only.blockedWrites = blocked;
  }

  // ── Fase 0 + 3: base 1440 y capturas por tema (arriba y abajo: el contenido
  //    desplaza dentro de su contenedor, no en el documento) ──
  if (!ONLY) for (const theme of ['light', 'dark']) {
    const ctx = await newContext({ width: 1440, height: 900 }, theme);
    const page = await open(ctx);
    await page.screenshot({ path: join(OUT, `resumen-1440-${theme}-top.png`) });
    await page.evaluate(() => document.querySelectorAll('.overflow-y-auto').forEach((el) => el.scrollTo(0, el.scrollHeight)));
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(OUT, `resumen-1440-${theme}-bottom.png`) });
    await ctx.close();
  }

  if (!ONLY) {
  // ── Fase 2: responsive ──
  report.phases.responsive = [];
  for (const vp of VIEWPORTS) {
    for (const theme of ['light', 'dark']) {
      const ctx = await newContext({ width: vp.width, height: vp.height }, theme);
      const page = await open(ctx);
      const m = await page.evaluate(() => {
        const doc = document.documentElement;
        const targets = [...document.querySelectorAll('a, button, input, select, [role="button"]')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => { const r = el.getBoundingClientRect(); return { name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), inline: getComputedStyle(el).display === 'inline' }; });
        return {
          horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          under24: targets.filter((t) => !t.inline && (t.w < 24 || t.h < 24)),
          under44: targets.filter((t) => !t.inline && (t.w < 44 || t.h < 44)).length,
        };
      });
      report.phases.responsive.push({ viewport: vp.name, theme, ...m });
      await page.screenshot({ path: join(OUT, `resumen-${vp.name}-${theme}.png`), fullPage: vp.width < 1024 });
      await ctx.close();
    }
  }

  // ── Fase 1: interacción ──
  {
    const ctx = await newContext({ width: 1440, height: 900 }, 'light');
    const page = await open(ctx);
    const steps = [];
    for (const label of ['3 meses', '6 meses', 'Año', 'Mes']) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.waitForLoadState('networkidle');
      steps.push({ range: label, pressed: await page.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed') });
    }
    await page.getByRole('button', { name: '3 meses', exact: true }).click();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: join(OUT, 'interaccion-rango-3m.png') });
    await page.getByRole('button', { name: 'Mes', exact: true }).click();
    // Tooltip de la gráfica (hover en el área del gráfico).
    const chart = page.locator('[role="img"]').first();
    const box = await chart.boundingBox();
    if (box) { await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5); await page.waitForTimeout(300); }
    await page.screenshot({ path: join(OUT, 'interaccion-tooltip.png') });
    await page.getByRole('button', { name: /Cambiar tema/ }).click();
    await page.screenshot({ path: join(OUT, 'interaccion-menu-tema.png') });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Registrar movimiento' }).click();
    steps.push({ dialog: await page.getByRole('dialog').isVisible() });
    await page.keyboard.press('Escape');
    report.phases.interaction = steps;
    await ctx.close();
  }

  // ── Fase 4: accesibilidad ──
  {
    const ctx = await newContext({ width: 1440, height: 900 }, 'light');
    const page = await open(ctx);
    const structure = await page.evaluate(() => ({
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
      headings: [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => `${h.tagName} ${h.textContent.trim().slice(0, 40)}`),
      landmarks: [...document.querySelectorAll('main, nav, aside, header, footer, [role=main], [role=navigation], [role=search]')].map((e) => `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[role=${e.getAttribute('role')}]` : ''}${e.getAttribute('aria-label') ? ` "${e.getAttribute('aria-label')}"` : ''}`),
      unlabeled: [...document.querySelectorAll('button, a, input, select')].filter((el) => {
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
        const labelled = el.id && document.querySelector(`label[for="${el.id}"]`);
        return !name && !labelled && !el.getAttribute('aria-labelledby');
      }).map((el) => el.outerHTML.slice(0, 100)),
    }));
    const order = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const visible = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== 'none';
        return { name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40), tag: el.tagName, focusVisible: visible };
      });
      if (f) order.push(f);
    }
    // Contraste calculado de cada nodo de texto contra su fondo opaco más cercano.
    const contrast = await page.evaluate(() => {
      const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
      const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a >= 0.99) return c; } return { r: 255, g: 255, b: 255 }; };
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const t = walker.currentNode; const el = t.parentElement; const txt = t.textContent.trim();
        if (!txt || !el || el.closest('[aria-hidden="true"], .sr-only, svg')) continue;
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const fg = parse(cs.color); if (!fg) continue;
        const bg = bgOf(el); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) out.push({ text: txt.slice(0, 40), ratio: Math.round(ratio * 100) / 100, color: cs.color, bg: `rgb(${bg.r},${bg.g},${bg.b})` });
      }
      return out;
    });
    report.phases.accessibility = { structure, tabOrder: order, focusNotVisible: order.filter((o) => !o.focusVisible), contrastFailures: contrast };
    await ctx.close();
  }

  // ── Fase 5: estados (carga lenta, error, vacío) ──
  {
    const ctx = await newContext({ width: 1440, height: 900 }, 'light');
    await ctx.route('**/api/summary/series**', async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    await ctx.route('**/api/movements**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500,"message":"Error simulado"}' }));
    await ctx.route('**/api/notifications**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"count":0,"notifications":[]}' }));
    const page = await ctx.newPage();
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(OUT, 'estados-carga.png') });
    // Esperar a que agoten los reintentos de React Query (5xx → 2 reintentos).
    await page.getByRole('button', { name: 'Reintentar' }).first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.evaluate(() => document.querySelectorAll('.overflow-y-auto').forEach((el) => el.scrollTo(0, el.scrollHeight)));
    await page.screenshot({ path: join(OUT, 'estados-error-vacio.png') });
    report.phases.states = {
      loading: await page.getByRole('status', { name: /Cargando gráfica/ }).count(),
      errorRetry: await page.getByRole('button', { name: 'Reintentar' }).count(),
      emptyAlerts: await page.getByText('Sin alertas pendientes.').count(),
    };
    await ctx.close();
  }

  // ── Login (público) ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
    await page.screenshot({ path: join(OUT, 'login-1440.png') });
    await ctx.close();
  }
  } // fin de la revisión completa (sin --only)
} finally {
  await browser.close();
  execFileSync(SESSION_SH, ['delete', session.sid], { stdio: ['ignore', 'ignore', 'inherit'] });
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`Informe: ${join(OUT, 'report.json')}`);
}
