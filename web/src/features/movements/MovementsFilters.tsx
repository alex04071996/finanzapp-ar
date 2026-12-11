import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Search, X } from 'lucide-react';
import type { MovementKind } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { capitalize, monthName } from '@/lib/format';
import { CATEGORY_LABELS, EXPENSE_CATEGORY_OPTIONS, INCOME_CATEGORY_OPTIONS, KIND_LABELS, UNCATEGORIZED_LABEL } from '@/lib/labels';
import { creditCardsQuery, debitAccountsQuery } from '@/lib/queries';
import {
  RANGE_LABELS,
  RANGES,
  UNCATEGORIZED,
  hasActiveFilters,
  monthYears,
  type CategoryFilter,
  type MovementsSearch,
  type RangePreset,
} from './search';

// Fase 7a-1: categorías de gasto e ingreso (con las derivadas) + "Sin categoría".
const CATEGORY_FILTER_LABELS: Record<CategoryFilter, string> = { [UNCATEGORIZED]: UNCATEGORIZED_LABEL, ...CATEGORY_LABELS };
const CATEGORY_FILTER_GROUPS: { label?: string; values: CategoryFilter[] }[] = [
  { values: [UNCATEGORIZED] },
  { label: 'Gastos', values: EXPENSE_CATEGORY_OPTIONS.map((o) => o.value) },
  { label: 'Ingresos', values: [...INCOME_CATEGORY_OPTIONS.map((o) => o.value), 'RENDIMIENTOS'] },
];

type Patch = Partial<MovementsSearch>;
const ALL = '__all__';
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

function FilterLabel({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
      {children}
    </Label>
  );
}

// Selección múltiple con casillas dentro de un Popover (tipo y categoría).
function MultiSelect<T extends string>(props: {
  id: string;
  label: string;
  allLabel: string;
  options: Record<T, string>;
  value: T[] | undefined;
  onChange: (v: T[] | undefined) => void;
  disabled?: boolean;
  disabledHint?: string;
  // Fase 7a-1: secciones con título (sin título = sin encabezado).
  groups?: { label?: string; values: T[] }[];
}) {
  const selected = props.value ?? [];
  const groups = props.groups ?? [{ values: Object.keys(props.options) as T[] }];
  const summary =
    selected.length === 0 ? props.allLabel : selected.length === 1 ? props.options[selected[0]!] : `${selected.length} seleccionados`;
  const toggle = (v: T, on: boolean) => {
    const next = on ? [...selected, v] : selected.filter((x) => x !== v);
    props.onChange(next.length ? next : undefined);
  };
  return (
    <div className="grid gap-1.5">
      <FilterLabel htmlFor={props.id}>{props.label}</FilterLabel>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            id={props.id}
            variant="outline"
            className="h-10 w-full justify-between font-normal"
            disabled={props.disabled}
            title={props.disabled ? props.disabledHint : undefined}
          >
            <span className="truncate">{props.disabled ? props.disabledHint : summary}</span>
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="max-h-80 w-64 overflow-y-auto p-2">
          <fieldset>
            <legend className="sr-only">{props.label}</legend>
            {groups.map((g, gi) => (
              <div key={g.label ?? gi} role="group" aria-label={g.label} className={gi > 0 ? 'mt-1 border-t border-border pt-1' : undefined}>
                {g.label && <p className="px-2 pt-1.5 pb-0.5 text-xs font-semibold text-muted-foreground uppercase">{g.label}</p>}
                {g.values.map((v) => {
                  const cid = `${props.id}-${v}`;
                  return (
                    <div key={v} className="flex min-h-9 items-center gap-2.5 rounded-md px-2 hover:bg-muted">
                      <Checkbox id={cid} checked={selected.includes(v)} onCheckedChange={(c) => toggle(v, c === true)} />
                      <Label htmlFor={cid} className="flex-1 cursor-pointer py-2 font-normal">
                        {props.options[v]}
                      </Label>
                    </div>
                  );
                })}
              </div>
            ))}
          </fieldset>
          {selected.length > 0 && (
            <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={() => props.onChange(undefined)}>
              Quitar selección
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function MovementsFilters({
  search,
  today,
  onChange,
  onClear,
}: {
  search: MovementsSearch;
  today: string;
  onChange: (patch: Patch) => void;
  onClear: () => void;
}) {
  const id = useId();
  const accounts = useQuery(debitAccountsQuery(true));
  const cards = useQuery(creditCardsQuery(true));
  const range: RangePreset = search.range ?? 'this_month';
  const month = search.month ?? today.slice(0, 7);

  // Búsqueda con debounce (300 ms): el campo responde al instante y la URL/
  // consulta se actualizan al dejar de escribir.
  const [q, setQ] = useState(search.q ?? '');
  useEffect(() => setQ(search.q ?? ''), [search.q]);
  // El debounce reacciona SOLO a lo que se escribe; el callback y la búsqueda
  // vigentes se leen de una ref (Fase 8a-2: lint de hooks sin cambiar el efecto).
  const latest = useRef({ onChange, current: search.q });
  latest.current = { onChange, current: search.q };
  useEffect(() => {
    const t = setTimeout(() => {
      const { onChange: change, current } = latest.current;
      if ((current ?? '') !== q.trim()) change({ q: q.trim() || undefined });
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const target = search.account ? `a:${search.account}` : search.card ? `c:${search.card}` : ALL;
  const principals = (accounts.data ?? []).filter((a) => !a.is_sub_account);

  return (
    <section aria-label="Filtros" className="grid gap-3 rounded-card border border-border bg-card px-5 py-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] items-end gap-3">
        {/* Rango de fechas */}
        <div className="grid gap-1.5">
          <FilterLabel htmlFor={`${id}-range`}>Periodo</FilterLabel>
          <Select
            value={range}
            onValueChange={(v) => {
              const r = v as RangePreset;
              onChange({
                range: r === 'this_month' ? undefined : r,
                month: r === 'month' ? month : undefined,
                from: r === 'custom' ? (search.from ?? `${today.slice(0, 8)}01`) : undefined,
                to: r === 'custom' ? (search.to ?? today) : undefined,
              });
            }}
          >
            <SelectTrigger id={`${id}-range`} className="h-10 data-[size=default]:h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {RANGES.map((r) => (
                <SelectItem key={r} value={r}>
                  {RANGE_LABELS[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* "Elegir mes": mes + año (sin <input type="month">, que Firefox de escritorio no tiene) */}
        {range === 'month' && (
          <div className="grid gap-1.5">
            <span id={`${id}-month-label`} className="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
              Mes
            </span>
            <div className="flex gap-2" role="group" aria-labelledby={`${id}-month-label`}>
              <Select value={month.slice(5, 7)} onValueChange={(m) => onChange({ month: `${month.slice(0, 4)}-${m}` })}>
                <SelectTrigger className="h-10 data-[size=default]:h-10 flex-1" aria-label="Mes">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {MONTHS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {capitalize(monthName(`2000-${m}`))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={month.slice(0, 4)} onValueChange={(y) => onChange({ month: `${y}-${month.slice(5, 7)}` })}>
                <SelectTrigger className="h-10 data-[size=default]:h-10 w-24" aria-label="Año">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {monthYears(today).map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {range === 'custom' && (
          <>
            <div className="grid gap-1.5">
              <FilterLabel htmlFor={`${id}-from`}>Desde</FilterLabel>
              <Input
                id={`${id}-from`}
                type="date"
                className="h-10"
                value={search.from ?? ''}
                max={search.to}
                onChange={(e) => onChange({ from: e.target.value || undefined })}
              />
            </div>
            <div className="grid gap-1.5">
              <FilterLabel htmlFor={`${id}-to`}>Hasta</FilterLabel>
              <Input
                id={`${id}-to`}
                type="date"
                className="h-10"
                value={search.to ?? ''}
                min={search.from}
                onChange={(e) => onChange({ to: e.target.value || undefined })}
              />
            </div>
          </>
        )}

        {/* Origen */}
        <div className="grid gap-1.5">
          <FilterLabel htmlFor={`${id}-source`}>Origen</FilterLabel>
          <Select
            value={search.source ?? ALL}
            onValueChange={(v) => {
              const source = v === ALL ? undefined : (v as 'credit' | 'debit');
              onChange({
                source,
                account: source === 'credit' ? undefined : search.account,
                card: source === 'debit' ? undefined : search.card,
                category: source === 'debit' ? undefined : search.category,
              });
            }}
          >
            <SelectTrigger id={`${id}-source`} className="h-10 data-[size=default]:h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={ALL}>Todos</SelectItem>
              <SelectItem value="credit">Crédito</SelectItem>
              <SelectItem value="debit">Débito</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Cuenta / tarjeta (incluye archivadas: su historial sigue visible) */}
        <div className="grid gap-1.5">
          <FilterLabel htmlFor={`${id}-target`}>Cuenta o tarjeta</FilterLabel>
          <Select
            value={target}
            onValueChange={(v) =>
              onChange(
                v === ALL
                  ? { account: undefined, card: undefined }
                  : v.startsWith('a:')
                    ? { account: v.slice(2), card: undefined, source: undefined, category: undefined }
                    : { card: v.slice(2), account: undefined, source: undefined },
              )
            }
          >
            <SelectTrigger id={`${id}-target`} className="h-10 data-[size=default]:h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-80">
              <SelectItem value={ALL}>Todas</SelectItem>
              {search.source !== 'credit' && principals.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Cuentas</SelectLabel>
                  {principals.map((a) => (
                    <SelectItem key={a.id} value={`a:${a.id}`}>
                      {a.archived_at ? `${a.name} (archivada)` : a.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              {search.source !== 'debit' && (cards.data ?? []).length > 0 && (
                <SelectGroup>
                  <SelectLabel>Tarjetas</SelectLabel>
                  {(cards.data ?? []).map((c) => (
                    <SelectItem key={c.id} value={`c:${c.id}`}>
                      {c.archived_at ? `${c.name} (archivada)` : c.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
        </div>

        <MultiSelect<MovementKind>
          id={`${id}-kind`}
          label="Tipo"
          allLabel="Todos"
          options={KIND_LABELS}
          value={search.kind}
          onChange={(kind) => onChange({ kind })}
        />
        <MultiSelect<CategoryFilter>
          id={`${id}-category`}
          label="Categoría"
          allLabel="Todas"
          options={CATEGORY_FILTER_LABELS}
          groups={CATEGORY_FILTER_GROUPS}
          value={search.category}
          onChange={(category) => onChange({ category })}
        />

        {/* Búsqueda */}
        <div className="grid gap-1.5">
          <FilterLabel htmlFor={`${id}-q`}>Buscar en la descripción</FilterLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id={`${id}-q`}
              type="search"
              className="h-10 pl-8"
              placeholder="Descripción"
              value={q}
              maxLength={100}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>
      </div>

      {hasActiveFilters(search) && (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClear}>
            <X aria-hidden="true" />
            Limpiar filtros
          </Button>
        </div>
      )}
    </section>
  );
}
