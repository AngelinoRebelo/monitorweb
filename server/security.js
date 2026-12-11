import { fetch as undiciFetch } from 'undici';

// ---------------------------------------------------------------- limite de tentativas
// Janela deslizante em memória (um único servidor no Fly). Protege cadastro, login e
// recuperação contra robôs e força bruta.

const buckets = new Map();

function hit(key, max, windowMs) {
  const now = Date.now();
  const list = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    buckets.set(key, list);
    return Math.ceil((windowMs - (now - list[0])) / 1000);
  }
  list.push(now);
  buckets.set(key, list);
  return 0;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, list] of buckets) {
    if (!list.length || now - list[list.length - 1] > 24 * 60 * 60 * 1000) buckets.delete(key);
  }
}, 10 * 60 * 1000).unref();

export function clientIp(req) {
  return String(req.get('cf-connecting-ip') || req.get('fly-client-ip') || req.ip || 'unknown');
}

/**
 * Middleware: limita por IP (e opcionalmente por e-mail do corpo).
 * Ex.: rateLimit('login', { max: 10, windowMin: 15, byEmail: true })
 */
export function rateLimit(name, { max, windowMin, byEmail = false }) {
  const windowMs = windowMin * 60 * 1000;
  return (req, res, next) => {
    const keys = [`${name}:ip:${clientIp(req)}`];
    if (byEmail) {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (email) keys.push(`${name}:email:${email}`);
    }
    for (const key of keys) {
      const wait = hit(key, max, windowMs);
      if (wait) {
        res.set('Retry-After', String(wait));
        const mins = Math.max(1, Math.ceil(wait / 60));
        return res.status(429).json({
          error: `Muitas tentativas. Aguarde ${mins} minuto${mins === 1 ? '' : 's'} e tente de novo.`,
          code: 'RATE_LIMITED',
        });
      }
    }
    return next();
  };
}

// ---------------------------------------------------------------- Cloudflare Turnstile
// Ativa quando TURNSTILE_SITE_KEY e TURNSTILE_SECRET_KEY estão nos secrets do Fly.

export function turnstileSiteKey() {
  return process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SITE_KEY
    ? process.env.TURNSTILE_SITE_KEY
    : null;
}

export async function verifyTurnstile(req) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || !process.env.TURNSTILE_SITE_KEY) return { ok: true, skipped: true };
  const token = String(req.body?.turnstileToken || '');
  if (!token) return { ok: false, error: 'Confirme que você não é um robô.' };
  try {
    const body = new URLSearchParams({ secret, response: token, remoteip: clientIp(req) });
    const res = await undiciFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    if (data.success) return { ok: true };
    const codes = data['error-codes'] || [];
    // Chave secreta errada no servidor não pode trancar todo mundo do lado de fora:
    // registra o problema e deixa passar (o limite de tentativas continua valendo).
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      console.error('[turnstile] TURNSTILE_SECRET_KEY inválida no servidor — verificação ignorada. Corrija o secret no Fly.');
      return { ok: true, misconfigured: true };
    }
    return { ok: false, error: 'Verificação anti-robô falhou. Tente de novo.', codes: data['error-codes'] };
  } catch (err) {
    console.error('[turnstile]', err?.message || err);
    return { ok: false, error: 'Não foi possível validar a verificação anti-robô. Tente de novo.' };
  }
}

/** Middleware que exige Turnstile válido (quando configurado). */
export async function requireTurnstile(req, res, next) {
  const r = await verifyTurnstile(req);
  if (r.ok) return next();
  return res.status(400).json({ error: r.error, code: 'CAPTCHA_FAILED' });
}
