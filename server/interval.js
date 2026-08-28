/** Piso absoluto do sistema (só admin pode liberar para usuários). */
export const MIN_INTERVAL_SECONDS = 5;
/** Mínimo padrão para usuários comuns. */
export const DEFAULT_USER_MIN_INTERVAL_SECONDS = 30;
/** Padrão ao criar monitor: 5 minutos. */
export const DEFAULT_INTERVAL_SECONDS = 300;
/** Máximo: 24 horas. */
export const MAX_INTERVAL_SECONDS = 24 * 60 * 60;

/**
 * @param {unknown} value
 * @param {number} [minSeconds]
 */
export function clampIntervalSeconds(value, minSeconds = DEFAULT_USER_MIN_INTERVAL_SECONDS) {
  const floor = Math.max(MIN_INTERVAL_SECONDS, Math.floor(Number(minSeconds) || DEFAULT_USER_MIN_INTERVAL_SECONDS));
  const n = Math.floor(Number(value) || DEFAULT_INTERVAL_SECONDS);
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(floor, n));
}

/**
 * Normaliza intervalo a partir de segundos e/ou minutos legados.
 * @param {{ intervalSeconds?: unknown, intervalMinutes?: unknown }} input
 * @param {{ minSeconds?: number }} [opts]
 */
export function normalizeIntervalSeconds(input = {}, opts = {}) {
  const minSeconds = opts.minSeconds ?? DEFAULT_USER_MIN_INTERVAL_SECONDS;
  const rawSec = Number(input.intervalSeconds);
  if (Number.isFinite(rawSec) && rawSec > 0) {
    return clampIntervalSeconds(rawSec, minSeconds);
  }
  const rawMin = Number(input.intervalMinutes);
  if (Number.isFinite(rawMin) && rawMin > 0) {
    return clampIntervalSeconds(rawMin * 60, minSeconds);
  }
  return clampIntervalSeconds(DEFAULT_INTERVAL_SECONDS, minSeconds);
}

/** Lê o intervalo efetivo de um monitor (compatível com dados antigos em minutos). */
export function getMonitorIntervalSeconds(monitor) {
  return normalizeIntervalSeconds(monitor || {}, { minSeconds: MIN_INTERVAL_SECONDS });
}

/**
 * Intervalo mínimo permitido para a conta.
 * Admin: sempre 5s. Demais: campo liberado pelo admin (padrão 30s).
 * @param {{ role?: string, minIntervalSeconds?: unknown } | null | undefined} user
 */
export function getUserMinIntervalSeconds(user) {
  if (user?.role === 'admin') return MIN_INTERVAL_SECONDS;
  const n = Number(user?.minIntervalSeconds);
  if (Number.isFinite(n) && n > 0) {
    return Math.min(MAX_INTERVAL_SECONDS, Math.max(MIN_INTERVAL_SECONDS, Math.floor(n)));
  }
  return DEFAULT_USER_MIN_INTERVAL_SECONDS;
}
