// @finanzapp/contracts — contrato de tipos API ↔ clientes (solo tipos).
// Fuente de verdad única: ningún cliente define tipos de API propios, y los
// serializadores del backend se tipan contra estos tipos (import type).

export * from './common';
export * from './config';
export * from './auth';
export * from './credit';
export * from './debit';
export * from './periods';
export * from './notifications';
export * from './summary';
export * from './movements';
export * from './categories';
export * from './stats';
export * from './recurring';
export * from './client-errors';
export * from './budget';
export * from './plans';
export * from './projection';
export * from './loans';
export * from './investments';
export * from './properties';
export * from './brokers';
export * from './jobs';
export * from './sync';
export * from './preferences'; // Fase 12-2
export * from './setup'; // Fase 13-1
