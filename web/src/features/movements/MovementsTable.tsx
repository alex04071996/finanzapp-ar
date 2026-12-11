import { createContext, Fragment, useContext, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { MovementDto, MovementSort } from '@finanzapp/contracts';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { Checkbox } from '@/components/ui/checkbox';
import { movementChip } from '@/lib/labels';
import { accountDisplay, amountDisplay } from './display';
import { ReversalBadge } from './ReversalBadge';

// ─────────────────────────────────────────────────────────────────────────
// Tabla de movimientos (Fase 3c-1). TanStack Table v9 como renderizador
// headless: filtros, orden y paginación son del SERVIDOR (GET /api/movements);
// la tabla solo define columnas y celdas. Una operación con partes (Fix H1) es
// UNA fila expandible que muestra sus partes debajo.
// ─────────────────────────────────────────────────────────────────────────

const features = tableFeatures({ columnMeta: {} as { className?: string; sortKey?: 'date' | 'amount' } });
const col = createColumnHelper<typeof features, MovementDto>();
export const rowKey = (m: MovementDto) => `${m.source}-${m.id}`;

// Fase 7a-1: selección múltiple (solo movimientos categorizables) para
// "Asignar categoría". Opcional: sin ella la tabla no muestra casillas.
export interface TableSelection {
  keys: Set<string>;
  toggle: (m: MovementDto, on: boolean) => void;
  toggleAll: (items: MovementDto[], on: boolean) => void;
}

// Estado de la tabla para celdas y encabezados. Las columnas son ESTÁTICAS y
// leen este contexto: así expandir u ordenar no vuelve a montar los botones y el
// foco del teclado se conserva.
interface TableCtx {
  expanded: Set<string>;
  toggle: (key: string) => void;
  sort: MovementSort;
  onSort: (s: MovementSort) => void;
  onOpen: (m: MovementDto) => void;
  fmt: Formatters;
  selection?: TableSelection;
  items: MovementDto[];
}
const Ctx = createContext<TableCtx | null>(null);
const useCtx = () => useContext(Ctx)!;

function SortHeader(props: { label: string; field: 'date' | 'amount' }) {
  const { sort, onSort } = useCtx();
  const active = sort.startsWith(props.field);
  const desc = sort.endsWith('desc');
  const next: MovementSort = `${props.field}_${active && desc ? 'asc' : 'desc'}`;
  const Icon = !active ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={() => onSort(next)}
      className={cn(
        'inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-small font-semibold uppercase hover:text-foreground',
        active && 'text-foreground',
      )}
    >
      {props.label}
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="sr-only">
        {active ? (desc ? ', orden descendente' : ', orden ascendente') : ''}. Ordenar {next.endsWith('desc') ? 'descendente' : 'ascendente'}
      </span>
    </button>
  );
}


function ExpandCell({ m }: { m: MovementDto }) {
  const { expanded, toggle } = useCtx();
  if (m.legs.length < 2) return null;
  const open = expanded.has(rowKey(m));
  return (
    <button
      type="button"
      onClick={() => toggle(rowKey(m))}
      aria-expanded={open}
      aria-controls={`legs-${rowKey(m)}`}
      className="grid size-7 cursor-pointer place-items-center rounded-small text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} aria-hidden="true" />
      <span className="sr-only">{open ? 'Ocultar' : 'Ver'} las {m.legs.length} partes de la operación</span>
    </button>
  );
}

function DescriptionCell({ m }: { m: MovementDto }) {
  const { onOpen } = useCtx();
  return (
    <button
      type="button"
      data-movement-open=""
      onClick={() => onOpen(m)}
      className="inline-flex min-h-6 cursor-pointer items-center text-left font-medium text-foreground underline-offset-4 hover:underline"
    >
      {m.description}
      <ReversalBadge m={m} />
      <span className="sr-only">, ver detalle</span>
    </button>
  );
}

function AmountCell({ m }: { m: MovementDto }) {
  const { fmt } = useCtx();
  const a = amountDisplay(m, fmt);
  return (
    <span className={cn('num font-semibold whitespace-nowrap', a.tone === 'positive' ? 'text-positive' : 'text-foreground')}>
      <span aria-hidden="true">{a.text}</span>
      <span className="sr-only">{a.sr}</span>
    </span>
  );
}

function SelectCell({ m }: { m: MovementDto }) {
  const { selection } = useCtx();
  if (!selection || !m.categorizable) return null;
  return (
    <Checkbox
      checked={selection.keys.has(rowKey(m))}
      onCheckedChange={(c) => selection.toggle(m, c === true)}
      aria-label={`Seleccionar ${m.description}`}
      className="size-6"
    />
  );
}

function SelectAllHeader() {
  const { selection, items } = useCtx();
  if (!selection) return null;
  const selectable = items.filter((m) => m.categorizable);
  const n = selectable.filter((m) => selection.keys.has(rowKey(m))).length;
  const state = n === 0 ? false : n === selectable.length ? true : 'indeterminate';
  return (
    <Checkbox
      checked={state}
      disabled={selectable.length === 0}
      onCheckedChange={(c) => selection.toggleAll(selectable, c === true)}
      aria-label="Seleccionar todos los movimientos cargados que llevan categoría"
      className="size-6"
    />
  );
}

const SELECT_COLUMN = col.display({
  id: 'select',
  header: () => <SelectAllHeader />,
  meta: { className: 'w-8 pr-0' },
  cell: ({ row }) => <SelectCell m={row.original} />,
});

const COLUMNS = col.columns([
  col.display({
    id: 'expand',
    header: () => <span className="sr-only">Partes</span>,
    meta: { className: 'w-9 pr-0' },
    cell: ({ row }) => <ExpandCell m={row.original} />,
  }),
  col.accessor('date', {
    header: () => <SortHeader label="Fecha" field="date" />,
    meta: { className: 'whitespace-nowrap', sortKey: 'date' },
    cell: (c) => <span className="num text-muted-foreground">{dmy(c.getValue())}</span>,
  }),
  col.accessor('description', {
    header: 'Descripción',
    cell: ({ row }) => <DescriptionCell m={row.original} />,
  }),
  col.display({
    id: 'account',
    header: 'Cuenta',
    cell: ({ row }) => <span className="text-muted-foreground">{accountDisplay(row.original)}</span>,
  }),
  col.display({
    id: 'category',
    header: 'Categoría',
    cell: ({ row }) => (
      <span className="inline-block rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
        {movementChip(row.original)}
      </span>
    ),
  }),
  col.accessor('amount', {
    header: () => (
      <span className="flex justify-end">
        <SortHeader label="Monto" field="amount" />
      </span>
    ),
    meta: { className: 'text-right', sortKey: 'amount' },
    cell: ({ row }) => <AmountCell m={row.original} />,
  }),
]);

const COLUMNS_WITH_SELECT = [SELECT_COLUMN, ...COLUMNS];

export function MovementsTable(props: {
  items: MovementDto[];
  sort: MovementSort;
  onSort: (s: MovementSort) => void;
  onOpen: (m: MovementDto) => void;
  selection?: TableSelection;
}) {
  const fmt = useFormatters();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const ctx = useMemo<TableCtx>(
    () => ({
      expanded,
      toggle: (k) =>
        setExpanded((prev) => {
          const next = new Set(prev);
          if (next.has(k)) next.delete(k);
          else next.add(k);
          return next;
        }),
      sort: props.sort,
      onSort: props.onSort,
      onOpen: props.onOpen,
      fmt,
      selection: props.selection,
      items: props.items,
    }),
    [expanded, props.sort, props.onSort, props.onOpen, fmt, props.selection, props.items],
  );

  const columns = props.selection ? COLUMNS_WITH_SELECT : COLUMNS;
  const table = useTable({ features, columns, data: props.items, getRowId: rowKey });

  const ariaSort = (key?: 'date' | 'amount') =>
    key && props.sort.startsWith(key) ? (props.sort.endsWith('desc') ? 'descending' : 'ascending') : undefined;

  return (
    <Ctx.Provider value={ctx}>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <caption className="sr-only">Movimientos con los filtros aplicados</caption>
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} className="text-left text-xs tracking-[0.04em] text-muted-foreground">
              {hg.headers.map((h) => (
                <th
                  key={h.id}
                  scope="col"
                  aria-sort={ariaSort(h.column.columnDef.meta?.sortKey)}
                  className={cn('px-2 pt-2 pb-2.5 font-semibold uppercase', h.column.columnDef.meta?.className)}
                >
                  <table.FlexRender header={h} />
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => {
            const m = row.original;
            const open = expanded.has(row.id);
            return (
              <Fragment key={row.id}>
                <tr className="border-t border-border">
                  {row.getAllCells().map((cell) => (
                    <td key={cell.id} className={cn('px-2 py-2.5 align-middle', cell.column.columnDef.meta?.className)}>
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
                {open && (
                  <tr id={`legs-${row.id}`} className="bg-muted/40">
                    <td colSpan={props.selection ? 2 : 1} />
                    <td colSpan={5} className="px-2 py-2">
                      <ul className="grid gap-1" aria-label={`Partes de ${m.description}`}>
                        {m.legs.map((l, i) => (
                          <li key={`${l.account.id}-${i}`} className="flex justify-between gap-4 text-[0.8125rem]">
                            <span className="text-muted-foreground">
                              {l.flow === 'out' ? 'Sale de' : 'Entra a'}{' '}
                              <span className="font-medium text-foreground">{l.account.name}</span>
                            </span>
                            <span className="num font-medium">{fmt.money(l.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
    </Ctx.Provider>
  );
}
