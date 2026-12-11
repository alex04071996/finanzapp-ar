import {
  ArrowLeftRight,
  BriefcaseBusiness,
  CalendarCheck,
  ChartColumn,
  Repeat,
  ChartPie,
  ChartSpline,
  CreditCard,
  HandCoins,
  LayoutDashboard,
  Target,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

// Menú lateral (maqueta aprobada). Las entradas `soon` se muestran con la
// etiqueta "Pronto" y SIN ruta (no son enlaces ni botones).
export type NavItem =
  | { label: string; icon: LucideIcon; to: '/' | '/credit' | '/debit' | '/movements' | '/period' | '/stats' | '/recurring' | '/budget' | '/plans' | '/projection' | '/loans' | '/investments' | '/income' | '/settings' }
  | { label: string; icon: LucideIcon; soon: true };

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  { items: [{ label: 'Resumen', icon: LayoutDashboard, to: '/' }] },
  {
    label: 'Control',
    items: [
      { label: 'Crédito', icon: CreditCard, to: '/credit' },
      { label: 'Débito', icon: Wallet, to: '/debit' },
      { label: 'Movimientos', icon: ArrowLeftRight, to: '/movements' },
      { label: 'Ingresos extra', icon: BriefcaseBusiness, to: '/income' }, // Fase 11-1
      { label: 'Corte mensual', icon: CalendarCheck, to: '/period' },
    ],
  },
  // Fase 7a-2: análisis del gasto (estadísticas).
  { label: 'Análisis', items: [{ label: 'Estadísticas', icon: ChartColumn, to: '/stats' }] },
  {
    label: 'Planificación',
    items: [
      { label: 'Recurrentes', icon: Repeat, to: '/recurring' }, // Fase 8a-1
      { label: 'Presupuesto', icon: ChartPie, to: '/budget' }, // Fase 8a-2
      { label: 'Metas', icon: Target, to: '/plans' }, // Fase 8b-1
      { label: 'Proyección', icon: ChartSpline, to: '/projection' }, // Fase 8b-2
    ],
  },
  {
    label: 'Patrimonio',
    items: [
      { label: 'Inversiones', icon: TrendingUp, to: '/investments' }, // Fase 10a-1
      { label: 'Préstamos', icon: HandCoins, to: '/loans' }, // Fase 9-1
    ],
  },
];
