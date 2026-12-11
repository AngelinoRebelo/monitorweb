/**
 * Diário Oficial (DOERJ): todo dia baixa o jornal, separa as publicações dos órgãos que cada
 * usuário acompanha, interpreta os atos com IA e envia o relatório em PDF por e-mail (Brevo).
 *
 * O trabalho pesado é do motor Python em diario/engine.py; aqui ficam a configuração por
 * usuário, a fila (uma análise por vez, por causa do limite por minuto da IA), a agenda e o envio.
 * Acesso: admin sempre; demais usuários só com diarioAllowed (liberado no Admin).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { DATA_DIR } from './db.js';
import { listPublicUsers, updateUserRecordPublic, findUserByIdPublic } from './auth.js';
import { getBillingConfig } from './billing.js';
import { isMailConfigured, sendMail } from './mail.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(DATA_DIR, 'diario');
const SHARED = path.join(DIR, 'shared');
const USERS = path.join(DIR, 'users');
const PYTHON = process.env.DIARIO_PYTHON || 'python3';
const KEEP_PDF_DAYS = 30;
const MAX_RECIPIENTS = 10;
const RUN_TIMEOUT_MS = 45 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const USER_FILES = new Set(['relatorio.pdf', 'relatorio.html', 'trecho.pdf']);
const EMAIL_RE = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

export const DEFAULT_CONFIG = {
  orgs: ['Secretaria de Estado de Polícia Penal'],
  keywords: [],
  auto: true,
  time: '07:00',
  days: [0, 1, 2, 3, 4], // 0 = segunda … 6 = domingo
  sendTrecho: true,
  sendCompleto: true,
  sendEmail: true,
  emailTo: [], // vazio = e-mail da própria conta
};

/** Recebe o usuário público (publicUser), que já traz diarioAccess calculado (admin, pago ou liberado). */
export function canUseDiario(user) {
  return Boolean(user && user.active !== false && (user.role === 'admin' || user.diarioAccess === true));
}

/** Data, hora e dia da semana (0 = segunda) em Brasília. */
export function spNow(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    hhmm: `${p.hour}:${p.minute}`,
    hour: Number(p.hour),
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday),
  };
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

const userDir = (uid) => path.join(USERS, uid);
const editionDir = (uid, day) => path.join(USERS, uid, day);

// ---------------------------------------------------------------- configuração

export function getConfig(uid) {
  const saved = readJson(path.join(userDir(uid), 'config.json'), null);
  return { ...DEFAULT_CONFIG, ...(saved || {}), saved: Boolean(saved) };
}

export function parseConfig(body, current = DEFAULT_CONFIG) {
  const cfg = { ...DEFAULT_CONFIG, ...current };
  delete cfg.saved;
  if (body.orgs !== undefined) {
    const orgs = [...new Set((body.orgs || []).map((o) => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean))];
    if (!orgs.length) throw new Error('Informe pelo menos um órgão para acompanhar.');
    cfg.orgs = orgs.slice(0, 8);
  }
  if (body.keywords !== undefined) {
    cfg.keywords = [...new Set((body.keywords || []).map((k) => String(k).trim()).filter((k) => k.length >= 3))].slice(0, 40);
  }
  if (body.auto !== undefined) cfg.auto = Boolean(body.auto);
  if (body.time !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.time))) throw new Error('Horário inválido (use HH:MM).');
    cfg.time = String(body.time);
  }
  if (body.days !== undefined) {
    cfg.days = [...new Set((body.days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  }
  if (body.sendTrecho !== undefined) cfg.sendTrecho = Boolean(body.sendTrecho);
  if (body.sendCompleto !== undefined) cfg.sendCompleto = Boolean(body.sendCompleto);
  if (body.sendEmail !== undefined) cfg.sendEmail = Boolean(body.sendEmail);
  if (body.emailTo !== undefined) {
    const list = (Array.isArray(body.emailTo) ? body.emailTo : String(body.emailTo || '').split(/[\s,;]+/))
      .map((e) => String(e).trim().toLowerCase())
      .filter(Boolean);
    const bad = list.find((e) => !EMAIL_RE.test(e));
    if (bad) throw new Error(`E-mail inválido: ${bad}`);
    const uniq = [...new Set(list)];
    if (uniq.length > MAX_RECIPIENTS) throw new Error(`No máximo ${MAX_RECIPIENTS} destinatários.`);
    cfg.emailTo = uniq;
  }
  return cfg;
}

function saveConfig(uid, body) {
  const cfg = parseConfig(body, getConfig(uid));
  writeJson(path.join(userDir(uid), 'config.json'), cfg);
  return getConfig(uid);
}

// ---------------------------------------------------------------- edições

function getEdition(uid, day) {
  return readJson(path.join(editionDir(uid, day), 'edition.json'), null);
}

function updateEdition(uid, day, patch) {
  const cur = getEdition(uid, day) || { date: day, createdAt: new Date().toISOString(), sent: {} };
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  writeJson(path.join(editionDir(uid, day), 'edition.json'), next);
  return next;
}

function listEditions(uid) {
  let days = [];
  try {
    days = fs.readdirSync(userDir(uid)).filter((d) => DAY_RE.test(d));
  } catch {
    return [];
  }
  return days
    .sort()
    .reverse()
    .slice(0, 60)
    .map((day) => {
      const ed = getEdition(uid, day);
      if (!ed) return null;
      const files = [...USER_FILES].filter((n) => n !== 'relatorio.html' && fs.existsSync(path.join(editionDir(uid, day), n)));
      if (fs.existsSync(path.join(SHARED, day, 'completo.pdf'))) files.push('completo.pdf');
      return { ...ed, files };
    })
    .filter(Boolean);
}

export function filePath(uid, day, name) {
  if (!DAY_RE.test(day)) return null;
  let p = null;
  if (USER_FILES.has(name)) p = path.join(editionDir(uid, day), name);
  else if (name === 'completo.pdf') p = path.join(SHARED, day, name);
  return p && fs.existsSync(p) ? p : null;
}

function knownOrgs() {
  return readJson(path.join(SHARED, 'orgaos.json'), []);
}

// ---------------------------------------------------------------- cota de buscas
// Cada análise (manual, agendada ou reanálise) é uma «busca». O plano dá N buscas por dia
// (Cobranças → buscas incluídas); além disso, cada busca consome um crédito comprado (R$ 3 cada).
// Admin e quem foi liberado manualmente no Admin não têm limite.

function quotaFile(uid) {
  return path.join(userDir(uid), 'quota.json');
}

function isUnlimited(user) {
  return Boolean(user && (user.role === 'admin' || user.diarioAllowed === true));
}

export function quotaFor(user) {
  const cfg = getBillingConfig();
  const today = spNow().day;
  const q = readJson(quotaFile(user.id), {});
  const used = q.day === today ? Number(q.used) || 0 : 0;
  const raw = findUserByIdPublic(user.id);
  return {
    limited: !isUnlimited(user),
    included: cfg.diarioDailySearches,
    usedToday: used,
    remainingToday: Math.max(0, cfg.diarioDailySearches - used),
    credits: Math.max(0, Number(raw?.diarioCredits) || 0),
    extraPrice: cfg.diarioExtraPrice,
  };
}

class QuotaError extends Error {
  constructor(quota) {
    super(
      (quota.included === 1
        ? 'Você já usou a busca incluída de hoje. '
        : `Você já usou as ${quota.included} buscas incluídas de hoje. `) +
        `Compre uma busca adicional por R$ ${quota.extraPrice.toFixed(2).replace('.', ',')} para continuar.`
    );
    this.code = 'DIARIO_EXTRA_REQUIRED';
    this.quota = quota;
  }
}

/** Reserva uma busca: devolve como foi paga ('free' | 'included' | 'credit') ou lança QuotaError. */
function chargeSearch(user, { allowCredit = true } = {}) {
  if (isUnlimited(user)) return 'free';
  const quota = quotaFor(user);
  const today = spNow().day;
  if (quota.remainingToday > 0) {
    writeJson(quotaFile(user.id), { day: today, used: quota.usedToday + 1 });
    return 'included';
  }
  if (allowCredit && quota.credits > 0) {
    updateUserRecordPublic(user.id, { diarioCredits: quota.credits - 1 });
    writeJson(quotaFile(user.id), { day: today, used: quota.usedToday + 1 });
    return 'credit';
  }
  throw new QuotaError(quota);
}

/** Devolve a busca quando a análise não chegou a acontecer (erro, cancelada, sem edição). */
function refundSearch(uid, charge) {
  if (!charge || charge === 'free') return;
  const q = readJson(quotaFile(uid), {});
  if (q.day === spNow().day && Number(q.used) > 0) writeJson(quotaFile(uid), { day: q.day, used: Number(q.used) - 1 });
  if (charge === 'credit') {
    const raw = findUserByIdPublic(uid);
    updateUserRecordPublic(uid, { diarioCredits: Math.max(0, Number(raw?.diarioCredits) || 0) + 1 });
  }
}

// ---------------------------------------------------------------- fila

const queue = [];
let busy = null; // { uid, day, child, canceled }

function enqueue(uid, day, { send = false, reanalyze = false, charge = null } = {}) {
  const ed = getEdition(uid, day);
  if (ed && ['queued', 'running'].includes(ed.status)) throw new Error('Esta edição já está sendo processada.');
  const opts = { send: Boolean(send), reanalyze: Boolean(reanalyze), charge };
  queue.push({ uid, day, opts });
  const out = updateEdition(uid, day, { status: 'queued', stage: 'Na fila', progress: 0, error: null, opts });
  setImmediate(pump);
  return out;
}

function cancel(uid) {
  let n = 0;
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].uid === uid) {
      updateEdition(uid, queue[i].day, { status: 'error', error: 'Cancelado.', stage: '' });
      refundSearch(uid, queue[i].opts?.charge);
      queue.splice(i, 1);
      n += 1;
    }
  }
  if (busy?.uid === uid) {
    busy.canceled = true;
    busy.child?.kill('SIGTERM');
    n += 1;
  }
  return n;
}

async function pump() {
  if (busy || !queue.length) return;
  const job = queue.shift();
  busy = { ...job, child: null, canceled: false };
  try {
    await runJob(busy);
  } catch (err) {
    console.error('[diario] falha inesperada:', err);
    updateEdition(job.uid, job.day, { status: 'error', error: `Erro inesperado: ${err.message}` });
  } finally {
    const ed = getEdition(job.uid, job.day) || {};
    console.log(`[diario] ${job.uid.slice(0, 8)} ${job.day}: ${ed.status} · ${ed.error || ed.stage || ''}`);
    busy = null;
    setImmediate(pump);
  }
}

function runEngine(job) {
  const { uid, day, opts } = job;
  const cfg = getConfig(uid);
  const out = editionDir(uid, day);
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(SHARED, { recursive: true });
  const cfgFile = path.join(out, 'run-config.json');
  writeJson(cfgFile, { orgs: cfg.orgs, keywords: cfg.keywords });
  const args = ['-m', 'diario.engine', '--day', day, '--shared', SHARED, '--out', out, '--config', cfgFile];
  if (opts.reanalyze) args.push('--reanalyze');

  return new Promise((resolve) => {
    const child = spawn(PYTHON, args, { cwd: ROOT, env: process.env });
    job.child = child;
    let final = null;
    let buf = '';
    let errTail = '';
    const timer = setTimeout(() => {
      final = { error: 'A análise demorou demais e foi interrompida.' };
      child.kill('SIGTERM');
    }, RUN_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.stage !== undefined) {
          updateEdition(uid, day, {
            status: 'running',
            stage: msg.stage,
            ...(msg.progress !== undefined ? { progress: msg.progress } : {}),
          });
        }
        if (msg.done || msg.none || msg.error) final = msg;
      }
    });
    child.stderr.on('data', (chunk) => {
      errTail = (errTail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (err) => {
      final = { error: `Não foi possível iniciar o motor do Diário (${err.message}).` };
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!final && code !== 0) {
        if (errTail) console.error('[diario] motor:', errTail);
        final = { error: 'O motor do Diário falhou. Veja os logs do servidor.' };
      }
      resolve(final || { error: 'O motor do Diário terminou sem resposta.' });
    });
  });
}

async function runJob(job) {
  const { uid, day, opts } = job;
  updateEdition(uid, day, { status: 'running', stage: 'Iniciando', progress: 0.01 });
  const res = await runEngine(job);
  if (job.canceled) {
    updateEdition(uid, day, { status: 'error', error: 'Cancelado.', stage: '' });
    refundSearch(uid, opts.charge);
    return;
  }
  if (res.none) {
    updateEdition(uid, day, { status: 'none', stage: 'Sem edição publicada neste dia', progress: 1 });
    refundSearch(uid, opts.charge);
    return;
  }
  if (res.error) {
    updateEdition(uid, day, { status: 'error', error: res.error });
    refundSearch(uid, opts.charge);
    return;
  }
  const r = res.done;
  updateEdition(uid, day, {
    status: 'done',
    stage: 'Concluído',
    progress: 1,
    number: r.number,
    pagesTotal: r.pages_total,
    cadernos: r.cadernos,
    aiNote: r.ai_note || '',
    summary: { orgs: r.orgs, mentions: r.mentions },
  });
  if (opts.send && getConfig(uid).sendEmail) await sendEdition(uid, day).catch(() => {});
}

// ---------------------------------------------------------------- envio

function userEmail(uid) {
  return listPublicUsers().find((u) => u.id === uid)?.email || '';
}

export function recipients(uid) {
  const cfg = getConfig(uid);
  if (cfg.emailTo?.length) return cfg.emailTo;
  const own = userEmail(uid);
  return own ? [own] : [];
}

function niceDate(day) {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

async function sendEdition(uid, day) {
  const ed = getEdition(uid, day);
  const dir = editionDir(uid, day);
  if (!ed || ed.status !== 'done' || !fs.existsSync(path.join(dir, 'relatorio.pdf'))) {
    throw new Error('A análise desta edição ainda não está pronta.');
  }
  const to = recipients(uid);
  let result;
  if (!isMailConfigured()) {
    result = { ok: false, error: 'E-mail do site não configurado (BREVO_API_KEY e MAIL_FROM nos secrets do Fly).' };
  } else if (!to.length) {
    result = { ok: false, error: 'Nenhum destinatário.' };
  } else {
    const cfg = getConfig(uid);
    const attachSpecs = [
      { file: path.join(dir, 'relatorio.pdf'), name: `DOERJ-${day}-analise.pdf` },
      ...(cfg.sendTrecho
        ? [{ file: path.join(dir, 'trecho.pdf'), name: `DOERJ-${day}-trecho.pdf` }]
        : []),
      ...(cfg.sendCompleto !== false
        ? [{ file: path.join(SHARED, day, 'completo.pdf'), name: `DOERJ-${day}-completo.pdf` }]
        : []),
    ];
    const attachments = attachSpecs
      .filter((a) => fs.existsSync(a.file))
      .map((a) => ({
        name: a.name,
        content: fs.readFileSync(a.file).toString('base64'),
      }));
    const html = fs.readFileSync(path.join(dir, 'email.html'), 'utf8');
    const text = html.replace(/<li>/g, '\n• ').replace(/<\/(h2|h3|p)>/g, '\n\n').replace(/<[^>]+>/g, '').trim();
    const subject = `Diário Oficial RJ ${niceDate(day)} — análise`;
    const errors = [];
    for (const addr of to) {
      try {
        await sendMail({ to: addr, subject, html, text, attachments });
      } catch (err) {
        errors.push(`${addr}: ${err.message}`);
      }
    }
    result = errors.length
      ? { ok: errors.length < to.length, error: errors.join(' · ').slice(0, 500), to: to.length }
      : { ok: true, to: to.length };
  }
  const sent = { ...(ed.sent || {}), email: { ...result, at: new Date().toISOString() } };
  updateEdition(uid, day, { sent });
  if (!result.ok) throw new Error(result.error);
  return result;
}

// ---------------------------------------------------------------- agenda e limpeza

let lastCleanup = '';

function cleanup(today) {
  const limit = new Date(Date.parse(`${today}T12:00:00Z`) - KEEP_PDF_DAYS * 86400000).toISOString().slice(0, 10);
  let days = [];
  try {
    days = fs.readdirSync(SHARED).filter((d) => DAY_RE.test(d) && d < limit);
  } catch {
    return;
  }
  for (const d of days) {
    for (const f of fs.readdirSync(path.join(SHARED, d))) {
      if (f.endsWith('.pdf')) fs.rmSync(path.join(SHARED, d, f), { force: true });
    }
  }
}

function schedulerTick() {
  const now = spNow();
  if (lastCleanup !== now.day) {
    lastCleanup = now.day;
    cleanup(now.day);
  }
  for (const user of listPublicUsers()) {
    if (!canUseDiario(user)) continue;
    const cfg = getConfig(user.id);
    // só entra na agenda depois que o usuário salvou a configuração pelo menos uma vez
    if (!cfg.saved || !cfg.auto || !cfg.days.includes(now.weekday) || now.hhmm < cfg.time) continue;
    const ed = getEdition(user.id, now.day);
    if (ed && ['done', 'running', 'queued'].includes(ed.status)) continue;
    if (ed && Date.now() - Date.parse(ed.updatedAt || 0) < 30 * 60 * 1000) continue; // tenta de novo a cada 30 min
    if (ed && now.hour >= 16) continue; // desiste do dia
    // A busca agendada usa a cota do dia; não gasta crédito comprado sem o usuário pedir.
    let charge;
    try {
      charge = chargeSearch(user, { allowCredit: false });
    } catch {
      continue;
    }
    try {
      enqueue(user.id, now.day, { send: true, charge });
    } catch {
      refundSearch(user.id, charge);
    }
  }
}

export function startDiario() {
  fs.mkdirSync(USERS, { recursive: true });
  for (const uid of fs.readdirSync(USERS)) {
    let days = [];
    try {
      days = fs.readdirSync(userDir(uid)).filter((d) => DAY_RE.test(d)).sort();
    } catch {
      continue;
    }
    for (const day of days) {
      const ed = getEdition(uid, day);
      if (ed && ['running', 'queued'].includes(ed.status)) {
        queue.push({ uid, day, opts: { send: Boolean(ed.opts?.send), reanalyze: false, charge: ed.opts?.charge || null } });
        updateEdition(uid, day, { status: 'queued', stage: 'Retomando após reinício do servidor' });
      }
    }
  }
  setImmediate(pump);
  setInterval(() => {
    try {
      schedulerTick();
    } catch (err) {
      console.error('[diario] agenda:', err);
    }
  }, 60 * 1000).unref();
}

// ---------------------------------------------------------------- rotas (/api/diario)

export const diarioRouter = Router();

diarioRouter.use((req, res, next) => {
  if (!canUseDiario(req.user)) {
    return res.status(403).json({
      error: 'O Diário Oficial não está liberado para a sua conta. Assine um plano do Diário em “Conheça o Diário Oficial”.',
      code: 'DIARIO_PLAN_REQUIRED',
    });
  }
  return next();
});

function aiProvider() {
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return null;
}

diarioRouter.get('/', (req, res) => {
  const uid = req.user.id;
  res.json({
    config: getConfig(uid),
    editions: listEditions(uid),
    orgsKnown: knownOrgs(),
    today: spNow().day,
    ai: aiProvider(),
    mail: isMailConfigured(),
    accountEmail: req.user.email,
    queue: queue.length + (busy ? 1 : 0),
    quota: quotaFor(req.user),
  });
});

diarioRouter.put('/config', (req, res) => {
  try {
    res.json({ config: saveConfig(req.user.id, req.body || {}) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

diarioRouter.post('/run', (req, res) => {
  const day = String(req.body?.date || spNow().day);
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(day))) return res.status(400).json({ error: 'Data inválida.' });
  if (day > spNow().day) return res.status(400).json({ error: 'Essa data ainda não chegou.' });
  if (day < '2010-01-01') return res.status(400).json({ error: 'Data muito antiga.' });
  const cur = getEdition(req.user.id, day);
  if (cur && ['queued', 'running'].includes(cur.status)) {
    return res.status(400).json({ error: 'Esta edição já está sendo processada.' });
  }
  let charge;
  try {
    charge = chargeSearch(req.user);
  } catch (err) {
    return res.status(402).json({ error: err.message, code: err.code, quota: err.quota });
  }
  try {
    const ed = enqueue(req.user.id, day, { send: req.body?.send, reanalyze: req.body?.reanalyze, charge });
    res.json({ edition: ed, quota: quotaFor(req.user) });
  } catch (err) {
    refundSearch(req.user.id, charge);
    res.status(400).json({ error: err.message });
  }
});

diarioRouter.post('/cancel', (req, res) => {
  res.json({ canceled: cancel(req.user.id) });
});

diarioRouter.post('/test-email', async (req, res) => {
  if (!isMailConfigured()) return res.status(400).json({ error: 'E-mail do site não configurado.' });
  const to = recipients(req.user.id);
  if (!to.length) return res.status(400).json({ error: 'Nenhum destinatário.' });
  const errors = [];
  for (const addr of to) {
    try {
      await sendMail({
        to: addr,
        subject: 'MonitorWeb — teste do Diário Oficial',
        html: '<p>O envio do <strong>Diário Oficial</strong> por e-mail está funcionando.</p>',
        text: 'O envio do Diário Oficial por e-mail está funcionando.',
      });
    } catch (err) {
      errors.push(`${addr}: ${err.message}`);
    }
  }
  if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  res.json({ ok: true, to });
});

diarioRouter.post('/:day/send', async (req, res) => {
  if (!DAY_RE.test(req.params.day)) return res.status(404).json({ error: 'Edição não encontrada.' });
  try {
    res.json({ result: await sendEdition(req.user.id, req.params.day) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

diarioRouter.delete('/:day', (req, res) => {
  const { day } = req.params;
  if (!DAY_RE.test(day)) return res.status(404).json({ error: 'Edição não encontrada.' });
  if (busy?.uid === req.user.id && busy.day === day) {
    return res.status(400).json({ error: 'Aguarde terminar ou cancele antes de excluir.' });
  }
  const i = queue.findIndex((j) => j.uid === req.user.id && j.day === day);
  if (i >= 0) queue.splice(i, 1);
  fs.rmSync(editionDir(req.user.id, day), { recursive: true, force: true });
  res.json({ ok: true });
});

diarioRouter.get('/:day/files/:name', (req, res) => {
  const { day, name } = req.params;
  const p = filePath(req.user.id, day, name);
  if (!p) return res.status(404).json({ error: 'Arquivo não encontrado.' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (name.endsWith('.html')) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(fs.readFileSync(p, 'utf8'));
  }
  const nice = {
    'relatorio.pdf': `DOERJ-${day}-analise.pdf`,
    'trecho.pdf': `DOERJ-${day}-trecho.pdf`,
    'completo.pdf': `DOERJ-${day}-completo.pdf`,
  }[name];
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${nice}"`);
  return fs.createReadStream(p).pipe(res);
});
