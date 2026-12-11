import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Copy, Monitor, Plus, Smartphone } from 'lucide-react';
import type { InstanceConfig, ReauthTimeoutMinutes } from '@finanzapp/contracts';
import { cn } from 'cn';
import { PageHeader } from '@/components/layout/PageHeader';
import { AppearanceSection } from './AppearanceSection';
import { ClientErrorsSection } from './ClientErrorsSection';
import { IsrRatesSection } from './IsrRatesSection';
import { ServerSection } from './ServerSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError, TextField } from '@/features/movements/forms/fields';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { authApi, configApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { markSignedOut, setSessionUser, useSession } from '@/lib/auth/session';
import { dmyInstant } from '@/lib/dates';
import { relativeTime } from '@/lib/notifications';
import { configQuery, invitationsQuery, securityQuestionsQuery, securityStatusQuery, sessionsQuery } from '@/lib/queries';
import {
  CURRENCIES,
  CURRENCY_LOCALE,
  formatPreview,
  LOCALES,
  SECURITY_QUESTIONS,
  TIMEZONE_GROUPS,
  validatePassword,
  validateProfile,
  validateQuestions,
  type PasswordField,
  type PasswordState,
  type ProfileField,
  type ProfileState,
  type QuestionRow,
} from './logic';

const NATIVE_SELECT = 'h-10 w-full rounded-control border border-control bg-surface px-3 text-sm text-foreground';

// Botón de guardar sin `disabled` mientras trabaja (conserva el foco).
function SaveButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button
      type="submit"
      size="lg"
      className="h-10 min-w-32 aria-disabled:cursor-progress aria-disabled:opacity-70"
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      {busy ? 'Guardando…' : children}
    </Button>
  );
}

function Saved({ show, text = 'Guardado.' }: { show: boolean; text?: string }) {
  return (
    <p role="status" className="text-sm text-positive">
      {show ? text : ''}
    </p>
  );
}

// Tras cambiar usuario/correo/contraseña el servidor cierra TODAS las sesiones.
function useSignedOutRedirect() {
  const navigate = useNavigate();
  return () => {
    markSignedOut();
    void navigate({ to: '/login', search: { reason: 'credentials' }, replace: true });
  };
}

// /settings (Fase 3c-4): paridad con Ajustes del móvil + tema y confirmación de contraseña.
export function SettingsPage() {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Ajustes" description="Tu cuenta, la seguridad, la instancia y la apariencia." />
      <div className="grid grid-cols-1 items-start gap-4 2xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          <ProfileSection />
          <PasswordSection />
          <QuestionsSection />
        </div>
        <div className="flex flex-col gap-4">
          <ServerSection />
          <InstanceSection />
          <IsrRatesSection />
          <AppearanceSection />
          <ReauthSection />
          <SessionsSection />
          <InvitationsSection />
          <ClientErrorsSection />
        </div>
      </div>
    </div>
  );
}

function ProfileSection() {
  const { user } = useSession();
  const signedOut = useSignedOutRedirect();
  const [s, setS] = useState<ProfileState>({ full_name: user?.full_name ?? '', username: user?.username ?? '', email: user?.email ?? '' });
  const [errors, setErrors] = useState<Partial<Record<ProfileField, string>>>({});
  const [unchanged, setUnchanged] = useState(false);
  const save = useMutation({
    mutationFn: (v: { body: Parameters<typeof authApi.updateProfile>[0]; endsSessions: boolean }) => authApi.updateProfile(v.body).then((r) => ({ r, v })),
    onSuccess: async ({ r, v }) => {
      if (r.sessions_invalidated) return signedOut();
      if (user) setSessionUser({ ...user, full_name: v.body.full_name ?? user.full_name });
    },
  });
  if (!user) return null;
  const set = (k: ProfileField) => (v: string) => {
    save.reset();
    setUnchanged(false);
    setS((p) => ({ ...p, [k]: v }));
  };
  const preview = validateProfile(s, user);
  const endsSessions = preview.ok && preview.value.endsSessions;

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateProfile(s, user!);
    setErrors(r.ok ? {} : r.errors);
    if (!r.ok) return;
    if (Object.keys(r.value.body).length === 0) return setUnchanged(true);
    save.mutate(r.value);
  }

  return (
    <Block title="Perfil">
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <TextField label="Nombre" value={s.full_name} onChange={set('full_name')} error={errors.full_name} maxLength={150} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Usuario" value={s.username} onChange={set('username')} error={errors.username} maxLength={50} />
          <TextField label="Correo electrónico" value={s.email} onChange={set('email')} error={errors.email} maxLength={255} />
        </div>
        <p className={cn('text-[0.8125rem]', endsSessions ? 'rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-foreground' : 'text-muted-foreground')}>
          Cambiar el usuario o el correo cierra todas tus sesiones (web y app) y tendrás que volver a entrar.
        </p>
        {unchanged && (
          <p role="status" className="text-sm text-muted-foreground">
            No hay cambios que guardar.
          </p>
        )}
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <div className="flex items-center justify-end gap-3">
          <Saved show={save.isSuccess} />
          <SaveButton busy={save.isPending}>{endsSessions ? 'Guardar y volver a entrar' : 'Guardar'}</SaveButton>
        </div>
      </form>
    </Block>
  );
}

function PasswordSection() {
  const cfg = useQuery(configQuery());
  const signedOut = useSignedOutRedirect();
  const isDefault = cfg.data?.password_is_default === true;
  const [s, setS] = useState<PasswordState>({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<PasswordField, string>>>({});
  const save = useMutation({ mutationFn: authApi.changePassword, onSuccess: () => signedOut() });
  const set = (k: PasswordField) => (v: string) => setS((p) => ({ ...p, [k]: v }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validatePassword(s, isDefault);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) save.mutate(r.value);
  }

  const pw = (label: string, k: PasswordField, autoComplete: string) => (
    <Field label={label} error={errors[k]}>
      {(a) => <Input {...a} type="password" autoComplete={autoComplete} className="h-10" value={s[k]} onChange={(e) => set(k)(e.target.value)} />}
    </Field>
  );

  return (
    <Block title="Contraseña">
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {isDefault ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">Tu contraseña es la predeterminada: elige una nueva.</p>
        ) : (
          pw('Contraseña actual', 'current', 'current-password')
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {pw('Nueva contraseña', 'next', 'new-password')}
          {pw('Confirmar la nueva', 'confirm', 'new-password')}
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">Al cambiarla se cierran todas tus sesiones (web y app).</p>
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <div className="flex justify-end">
          <SaveButton busy={save.isPending}>Cambiar contraseña</SaveButton>
        </div>
      </form>
    </Block>
  );
}

function QuestionsSection() {
  const qc = useQueryClient();
  const status = useQuery(securityStatusQuery());
  const current = useQuery(securityQuestionsQuery());
  const [rows, setRows] = useState<QuestionRow[]>([
    { index: '', answer: '' },
    { index: '', answer: '' },
    { index: '', answer: '' },
  ]);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: authApi.setSecurityQuestions,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['auth', 'security'] });
      setEditing(false);
      setRows(rows.map(() => ({ index: '', answer: '' })));
    },
  });
  const configured = status.data?.configured === true;

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateQuestions(rows);
    setErrors(r.ok ? {} : r.errors);
    if (r.ok) save.mutate({ questions: r.value });
  }

  return (
    <Block title="Preguntas de seguridad">
      {status.isPending ? (
        <LoadingRows rows={2} label="Cargando preguntas" />
      ) : status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Sirven para recuperar tu cuenta si olvidas la contraseña.{' '}
            <span className={cn('font-medium', configured ? 'text-foreground' : 'text-warning')}>{configured ? 'Configuradas.' : 'Pendientes de configurar.'}</span>
          </p>
          {configured && !editing && (
            <>
              <ul className="list-inside list-disc text-sm">
                {(current.data ?? []).map((q) => (
                  <li key={q.question_index}>{q.question_text}</li>
                ))}
              </ul>
              <Saved show={save.isSuccess} text="Preguntas actualizadas." />
              <Button variant="outline" size="lg" className="h-10 self-start" onClick={() => setEditing(true)}>
                Cambiar preguntas
              </Button>
            </>
          )}
          {(!configured || editing) && (
            <form onSubmit={submit} className="grid gap-4" noValidate>
              {rows.map((r, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-2">
                  <Field label={`Pregunta ${i + 1}`} error={errors[`q${i}`]}>
                    {(a) => (
                      <select
                        {...a}
                        className={NATIVE_SELECT}
                        value={r.index}
                        onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, index: e.target.value } : y)))}
                      >
                        <option value="">Elige una pregunta</option>
                        {SECURITY_QUESTIONS.map((q, qi) => (
                          <option key={qi} value={String(qi)} disabled={rows.some((o, j) => j !== i && o.index === String(qi))}>
                            {q}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <TextField
                    label={`Respuesta ${i + 1}`}
                    value={r.answer}
                    onChange={(v) => setRows((x) => x.map((y, j) => (j === i ? { ...y, answer: v } : y)))}
                    maxLength={200}
                  />
                </div>
              ))}
              <p className="text-[0.8125rem] text-muted-foreground">Las respuestas no distinguen mayúsculas y se guardan cifradas.</p>
              <FormError message={save.isError ? errorMessage(save.error) : null} />
              <div className="flex justify-end gap-2">
                {editing && (
                  <Button type="button" variant="outline" size="lg" className="h-10" onClick={() => setEditing(false)}>
                    Cancelar
                  </Button>
                )}
                <SaveButton busy={save.isPending}>Guardar preguntas</SaveButton>
              </div>
            </form>
          )}
        </>
      )}
    </Block>
  );
}

function InstanceSection() {
  const qc = useQueryClient();
  const cfg = useQuery(configQuery());
  const [s, setS] = useState<Pick<InstanceConfig, 'timezone' | 'currency' | 'locale'> | null>(null);
  useEffect(() => {
    if (cfg.data && s === null) setS({ timezone: cfg.data.timezone, currency: cfg.data.currency, locale: cfg.data.locale });
  }, [cfg.data, s]);
  const save = useMutation({
    mutationFn: configApi.update,
    onSuccess: (c) => qc.setQueryData(['config'], c),
  });
  const ids = { tz: useId(), cur: useId(), loc: useId() };
  if (cfg.isPending || !s) return <Block title="Instancia">{cfg.isError ? <ErrorState error={cfg.error} onRetry={() => void cfg.refetch()} /> : <LoadingRows rows={3} label="Cargando instancia" />}</Block>;
  const dirty = s.timezone !== cfg.data!.timezone || s.currency !== cfg.data!.currency || s.locale !== cfg.data!.locale;
  const zones = TIMEZONE_GROUPS.flatMap((g) => g.zones);

  return (
    <Block title="Instancia">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) save.mutate(s);
        }}
      >
        <p className="text-sm text-muted-foreground">Zona horaria de los cortes y recordatorios, y formato de montos y fechas para toda la app.</p>
        <div className="grid gap-1.5">
          <label htmlFor={ids.tz} className="text-sm font-medium">
            Zona horaria
          </label>
          <select id={ids.tz} className={NATIVE_SELECT} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })}>
            {!zones.includes(s.timezone) && <option value={s.timezone}>{s.timezone}</option>}
            {TIMEZONE_GROUPS.map((g) => (
              <optgroup key={g.region} label={g.region}>
                {g.zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor={ids.cur} className="text-sm font-medium">
              Moneda
            </label>
            <select
              id={ids.cur}
              className={NATIVE_SELECT}
              value={s.currency}
              onChange={(e) => setS({ ...s, currency: e.target.value, locale: CURRENCY_LOCALE[e.target.value] ?? s.locale })}
            >
              {!CURRENCIES.includes(s.currency) && <option value={s.currency}>{s.currency}</option>}
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={ids.loc} className="text-sm font-medium">
              Formato regional
            </label>
            <select id={ids.loc} className={NATIVE_SELECT} value={s.locale} onChange={(e) => setS({ ...s, locale: e.target.value })}>
              {!LOCALES.includes(s.locale) && <option value={s.locale}>{s.locale}</option>}
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-sm">
          Vista previa: <span className="num font-medium">{formatPreview(s.currency, s.locale)}</span>
        </p>
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <div className="flex items-center justify-end gap-3">
          <Saved show={save.isSuccess && !dirty} />
          <Button type="submit" size="lg" className="h-10 min-w-32" disabled={!dirty} aria-busy={save.isPending || undefined}>
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </Button>
        </div>
      </form>
    </Block>
  );
}

const REAUTH_OPTIONS: { value: ReauthTimeoutMinutes; label: string }[] = [
  { value: 15, label: '15 minutos' },
  { value: 30, label: '30 minutos (recomendado)' },
  { value: 60, label: '1 hora' },
  { value: 0, label: 'Nunca (desactivado)' },
];

// Tiempo de inactividad tras el cual la web pide la contraseña antes de guardar (Fase 3a).
function ReauthSection() {
  const qc = useQueryClient();
  const selectId = useId();
  const cfg = useQuery(configQuery());
  const [value, setValue] = useState<ReauthTimeoutMinutes | null>(null);
  useEffect(() => {
    if (cfg.data && value === null) setValue(cfg.data.reauth_timeout_minutes);
  }, [cfg.data, value]);
  const save = useMutation({
    mutationFn: (minutes: ReauthTimeoutMinutes) => configApi.update({ reauth_timeout_minutes: minutes }),
    onSuccess: (c) => qc.setQueryData(['config'], c),
  });
  const dirty = cfg.data !== undefined && value !== null && value !== cfg.data.reauth_timeout_minutes;

  return (
    <Block title="Confirmación de contraseña">
      <p className="text-sm text-muted-foreground">
        En la web, después de este tiempo sin actividad te pediremos tu contraseña antes de guardar cambios. Consultar y navegar
        siempre está permitido.
      </p>
      {cfg.isPending ? (
        <LoadingRows rows={1} label="Cargando" />
      ) : (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (value !== null) save.mutate(value);
          }}
        >
          <div className="grid min-w-64 flex-1 gap-1.5">
            <label htmlFor={selectId} className="text-sm font-medium">
              Pedir contraseña tras inactividad
            </label>
            <select
              id={selectId}
              className={NATIVE_SELECT}
              value={value ?? ''}
              onChange={(e) => {
                save.reset();
                setValue(Number(e.target.value) as ReauthTimeoutMinutes);
              }}
            >
              {REAUTH_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="lg" className="h-10" disabled={!dirty || save.isPending}>
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </Button>
          <p aria-live="polite" className="basis-full text-sm">
            {save.isError && <span className="text-destructive">{errorMessage(save.error)}</span>}
            {save.isSuccess && <span className="text-positive">Guardado.</span>}
          </p>
        </form>
      )}
    </Block>
  );
}

// Fase 13-2 (M-1/L-5): sesiones activas, con revocación individual. device_type
// es un dato que declara el cliente, no un control de seguridad (sin TOTP/2FA).
function SessionsSection() {
  const qc = useQueryClient();
  const q = useQuery(sessionsQuery());
  const revoke = useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
  });

  return (
    <Block title="Sesiones activas">
      <p className="text-sm text-muted-foreground">Cierra sesión en otros dispositivos que ya no reconozcas.</p>
      {revoke.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(revoke.error)}
        </p>
      )}
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando sesiones" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState>No hay sesiones activas.</EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {q.data.map((s) => {
            const Icon = s.device_type === 'mobile' ? Smartphone : Monitor;
            const busy = revoke.isPending && revoke.variables === s.id;
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div className="flex items-center gap-2.5">
                  <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                  <div>
                    <span className="font-medium">{s.device_type === 'mobile' ? 'Teléfono' : 'Navegador'}</span>
                    {s.current && <span className="ml-2 rounded-full bg-positive/10 px-2 py-0.5 text-[0.75rem] font-medium text-positive">Esta sesión</span>}
                    <span className="block text-[0.8125rem] text-muted-foreground">
                      Activa {relativeTime(s.last_activity_at).toLowerCase()} · desde el <span className="num">{dmyInstant(s.created_at)}</span>
                    </span>
                  </div>
                </div>
                {!s.current && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="aria-disabled:cursor-progress aria-disabled:opacity-70"
                    aria-disabled={busy || undefined}
                    onClick={() => {
                      if (!busy) revoke.mutate(s.id);
                    }}
                  >
                    {busy ? 'Cerrando…' : 'Cerrar sesión'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

function InvitationsSection() {
  const qc = useQueryClient();
  const q = useQuery(invitationsQuery());
  const [copied, setCopied] = useState('');
  const create = useMutation({
    mutationFn: authApi.createInvitation,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['auth', 'invitations'] });
    },
  });
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(`Código ${code} copiado.`);
    } catch {
      setCopied('No se pudo copiar; selecciónalo y cópialo a mano.');
    }
  }
  return (
    <Block
      title="Códigos de invitación"
      action={
        <Button
          variant="outline"
          size="sm"
          className="aria-disabled:cursor-progress aria-disabled:opacity-70"
          aria-disabled={create.isPending || undefined}
          onClick={() => {
            if (!create.isPending) create.mutate();
          }}
        >
          <Plus aria-hidden="true" />
          {create.isPending ? 'Generando…' : 'Generar código'}
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">Cada código permite crear una cuenta nueva en esta instancia una sola vez.</p>
      {create.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(create.error)}
        </p>
      )}
      {q.isPending ? (
        <LoadingRows rows={2} label="Cargando códigos" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState>Aún no has generado códigos.</EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {q.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <div>
                <span className="num font-mono font-semibold tracking-wider">{c.code}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">
                  Creado el <span className="num">{dmyInstant(c.created_at)}</span> ·{' '}
                  {c.used ? `Usado${c.used_at ? ` el ${dmyInstant(c.used_at)}` : ''}` : 'Disponible'}
                </span>
              </div>
              {!c.used && (
                <Button variant="ghost" size="sm" onClick={() => void copy(c.code)} aria-label={`Copiar el código ${c.code}`}>
                  <Copy aria-hidden="true" />
                  Copiar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {copied}
      </p>
    </Block>
  );
}
