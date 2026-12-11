// Aba Diário Oficial (DOERJ): execução, edições, órgãos, palavras-chave, agenda e e-mail.

const $ = (sel) => document.querySelector(sel);
const DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const STATUS = { queued: 'Na fila', running: 'Analisando', done: 'Concluído', error: 'Erro', none: 'Sem edição' };
const STATUS_CLASS = { done: 'ok', running: 'changed', queued: 'pending', error: 'error', none: 'pending' };

let api = null;
let state = null;
let timer = null;
let visible = false;
let configFilled = false;

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function niceDate(day) {
  const d = new Date(`${day}T12:00:00`);
  const wd = d.toLocaleDateString('pt-BR', { weekday: 'long' });
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${d.toLocaleDateString('pt-BR')}`;
}

function when(iso) {
  return iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
}

function pagesText(ranges) {
  const parts = (ranges || []).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  if (!parts.length) return '';
  return parts.length === 1 && !parts[0].includes('–') ? `p. ${parts[0]}` : `p. ${parts.join(', ')}`;
}

function flash(el, text, ok = false) {
  el.hidden = !text;
  el.textContent = text || '';
  el.classList.toggle('warn-text', Boolean(text) && !ok);
  el.classList.toggle('ok-text', Boolean(text) && ok);
}

function fileUrl(day, name, download = false) {
  return `/api/diario/${day}/files/${name}${download ? '?download=1' : ''}`;
}

function busyNow() {
  return (state?.editions || []).some((e) => e.status === 'queued' || e.status === 'running');
}

function schedule() {
  clearTimeout(timer);
  if (!visible) return;
  timer = setTimeout(() => load().catch(() => {}), busyNow() ? 2500 : 30000);
}

async function load() {
  state = await api('/diario');
  if (!configFilled) {
    fillConfig(state.config);
    configFilled = true;
  }
  renderStatus();
  renderQuota();
  renderEditions();
  renderOrgPick();
  schedule();
}

function renderStatus() {
  const c = state.config;
  const status = $('#dia-auto-status');
  if (!c.saved) {
    status.textContent = 'Confira as opções ao lado e clique em «Salvar» para ativar o envio automático.';
  } else if (c.auto && c.days.length) {
    const days = c.days.map((d) => DAYS[d]).join(', ');
    status.textContent = `Automático: ${days}, a partir das ${c.time}${c.sendEmail ? ' · envio por e-mail' : ' · sem e-mail'}.`;
  } else {
    status.textContent = 'Automático desligado: use «Analisar» quando quiser.';
  }
  const note = $('#dia-ai-note');
  const warns = [];
  if (!state.ai) warns.push('A análise por IA está desligada: falta a chave GROQ_API_KEY nos secrets do Fly (o relatório lista as publicações sem explicar).');
  if (!state.mail) warns.push('O e-mail do site não está configurado (BREVO_API_KEY e MAIL_FROM).');
  note.hidden = !warns.length;
  note.textContent = warns.join(' ');
  $('#dia-email-to').placeholder = state.accountEmail || 'voce@exemplo.com';
  const date = $('#dia-date');
  date.max = state.today;
  if (!date.value) date.value = state.today;
}

const brlFmt = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function renderQuota(forceShow = false) {
  const box = $('#dia-quota');
  const q = state?.quota;
  if (!box || !q) return;
  box.hidden = !q.limited;
  if (!q.limited) return;
  const out = q.remainingToday <= 0 && q.credits <= 0;
  box.classList.toggle('is-out', out || forceShow);
  $('#dia-quota-text').innerHTML =
    `Buscas hoje: <strong>${q.usedToday}/${q.included}</strong>` +
    (q.credits ? ` · créditos: <strong>${q.credits}</strong>` : '') +
    ` · busca adicional: <strong>${esc(brlFmt(q.extraPrice))}</strong>`;
}

function buyExtra() {
  const quantity = Number($('#dia-extra-qty')?.value) || 1;
  window.dispatchEvent(
    new CustomEvent('mw:buy-diario-extra', { detail: { quantity, unitPrice: state?.quota?.extraPrice } })
  );
}

function selectedOrgs() {
  return lines($('#dia-orgs')?.value || '');
}

function setSelectedOrgs(orgs) {
  const uniq = [...new Set((orgs || []).map((o) => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean))];
  const box = $('#dia-orgs');
  if (box) box.value = uniq.join('\n');
  renderOrgChips();
  renderOrgPick();
}

function renderOrgChips() {
  const host = $('#dia-orgs-chips');
  if (!host) return;
  const orgs = selectedOrgs();
  if (!orgs.length) {
    host.innerHTML = `<p class="meta dia-orgs-empty">Nenhum órgão ainda. Escolha na lista abaixo.</p>`;
    return;
  }
  host.innerHTML = orgs
    .map(
      (o, i) =>
        `<span class="dia-org-chip" data-org-idx="${i}">
          <span class="dia-org-chip-label">${esc(o)}</span>
          <button type="button" class="dia-org-chip-x" data-org-remove="${i}" title="Remover ${esc(o)}" aria-label="Remover ${esc(o)}">×</button>
        </span>`
    )
    .join('');
}

function addOrgFromPick(name) {
  const v = String(name || '').replace(/\s+/g, ' ').trim();
  if (!v) return;
  const cur = selectedOrgs();
  if (cur.some((o) => o.toLowerCase() === v.toLowerCase())) return;
  setSelectedOrgs([...cur, v]);
}

function fillConfig(c) {
  setSelectedOrgs(c.orgs || []);
  $('#dia-keywords').value = (c.keywords || []).join('\n');
  $('#dia-auto').checked = Boolean(c.auto);
  $('#dia-time').value = c.time || '07:00';
  $('#dia-send-email').checked = c.sendEmail !== false;
  $('#dia-trecho').checked = c.sendTrecho !== false;
  const completo = $('#dia-completo');
  if (completo) completo.checked = c.sendCompleto !== false;
  $('#dia-email-to').value = (c.emailTo || []).join(', ');
  $('#dia-days').innerHTML = DAYS.map(
    (d, i) =>
      `<label class="check"><input type="checkbox" value="${i}" ${c.days.includes(i) ? 'checked' : ''} /> ${d}</label>`
  ).join('');
}

function renderOrgPick() {
  const pick = $('#dia-org-pick');
  if (!pick) return;
  const known = state?.orgsKnown || [];
  const selected = new Set(selectedOrgs().map((o) => o.toLowerCase()));
  const prev = pick.value;
  pick.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = known.length ? 'Escolha…' : 'A lista aparece depois da primeira análise';
  pick.appendChild(placeholder);
  for (const o of known) {
    if (selected.has(String(o).toLowerCase())) continue;
    const opt = document.createElement('option');
    opt.value = o;
    opt.textContent = o;
    pick.appendChild(opt);
  }
  if (prev && [...pick.options].some((o) => o.value === prev)) pick.value = prev;
  else pick.value = '';
}

function editionHtml(ed) {
  const running = ed.status === 'queued' || ed.status === 'running';
  const s = ed.summary || {};
  const lines = (s.orgs || []).map((o) => {
    if (!o.found) return `<li><strong>${esc(o.name)}</strong> — nada publicado</li>`;
    const acts = o.acts ? `, ${o.acts} atos` : '';
    const nc = [];
    if (o.nomeacoes) nc.push(`${o.nomeacoes} nomeação(ões)`);
    if (o.convocacoes) nc.push(`${o.convocacoes} convocação(ões)`);
    const extra = nc.length ? ` · ${nc.join(', ')}` : '';
    return `<li><strong>${esc(o.name)}</strong> — ${o.pubs} publicações${acts}${extra} (${pagesText(o.ranges)})</li>`;
  });
  if (s.mentions != null && (state.config.keywords || []).length) {
    lines.push(`<li><strong>Palavras-chave</strong> — ${s.mentions ? `${s.mentions} ocorrências` : 'nenhuma ocorrência'}</li>`);
  }
  const email = ed.sent?.email;
  const sent = email
    ? `<p class="meta ${email.ok ? 'ok-text' : 'warn-text'}">E-mail ${email.ok ? `enviado ${when(email.at)}` : `falhou: ${esc(email.error)}`}</p>`
    : '';
  const files = new Set(ed.files || []);
  const buttons = [];
  if (ed.status === 'done') {
    buttons.push(`<a class="btn small" href="${fileUrl(ed.date, 'relatorio.html')}" target="_blank" rel="noopener">Ver análise</a>`);
    if (files.has('relatorio.pdf')) buttons.push(`<a class="btn small" href="${fileUrl(ed.date, 'relatorio.pdf', true)}">PDF da análise</a>`);
    if (files.has('trecho.pdf')) buttons.push(`<a class="btn small" href="${fileUrl(ed.date, 'trecho.pdf', true)}">Trecho do jornal</a>`);
    if (files.has('completo.pdf')) buttons.push(`<a class="btn small" href="${fileUrl(ed.date, 'completo.pdf', true)}">Jornal completo</a>`);
    buttons.push(`<button type="button" class="btn small" data-dia="send">Enviar por e-mail</button>`);
  }
  if (running) buttons.push(`<button type="button" class="btn small danger" data-dia="cancel">Cancelar</button>`);
  else {
    buttons.push(
      `<button type="button" class="btn small" data-dia="redo">${ed.status === 'done' ? 'Refazer análise' : 'Tentar de novo'}</button>`,
      `<button type="button" class="btn small danger" data-dia="delete">Excluir</button>`
    );
  }
  const pct = Math.round((ed.progress || 0) * 100);
  return `
    <article class="card dia-edition" data-day="${esc(ed.date)}">
      <div class="dia-edition-head">
        <div>
          <h3>${esc(niceDate(ed.date))}</h3>
          <p class="meta">${ed.number ? `edição nº ${esc(ed.number)} · ${ed.pagesTotal} páginas` : ''}</p>
        </div>
        <span class="status ${STATUS_CLASS[ed.status] || ''}">${STATUS[ed.status] || esc(ed.status)}</span>
      </div>
      ${running ? `<div class="dia-bar"><span style="width:${pct}%"></span></div><p class="meta">${esc(ed.stage || '')}</p>` : ''}
      ${ed.status === 'error' ? `<p class="meta warn-text">${esc(ed.error)}</p>` : ''}
      ${ed.status === 'none' ? '<p class="meta">Não houve edição neste dia (fim de semana ou feriado).</p>' : ''}
      ${lines.length ? `<ul class="dia-orgs">${lines.join('')}</ul>` : ''}
      ${ed.aiNote ? `<p class="meta warn-text">${esc(ed.aiNote)}</p>` : ''}
      ${sent}
      <div class="actions wrap">${buttons.join('')}</div>
    </article>`;
}

function renderEditions() {
  const list = $('#dia-list');
  const eds = state.editions || [];
  list.innerHTML = eds.length
    ? eds.map(editionHtml).join('')
    : '<p class="empty">Nenhuma edição analisada ainda. Escolha a data e clique em «Analisar».</p>';
}

function lines(text) {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function onEditionAction(e) {
  const btn = e.target.closest('[data-dia]');
  if (!btn) return;
  const day = btn.closest('[data-day]')?.dataset.day;
  const action = btn.dataset.dia;
  const msg = $('#dia-msg');
  if (action === 'delete' && !confirm(`Excluir a análise de ${niceDate(day)}?`)) return;
  btn.disabled = true;
  try {
    if (action === 'send') {
      const r = await api(`/diario/${day}/send`, { method: 'POST', body: '{}' });
      flash(msg, `Relatório enviado para ${r.result.to} destinatário(s).`, true);
    } else if (action === 'cancel') {
      await api('/diario/cancel', { method: 'POST', body: '{}' });
    } else if (action === 'redo') {
      await api('/diario/run', { method: 'POST', body: JSON.stringify({ date: day, reanalyze: true }) });
    } else if (action === 'delete') {
      await api(`/diario/${day}`, { method: 'DELETE' });
    }
    await load();
  } catch (err) {
    flash(msg, err.message);
    if (err.code === 'DIARIO_EXTRA_REQUIRED') renderQuota(true);
    btn.disabled = false;
  }
}

function bind() {
  $('#dia-run-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#dia-msg');
    flash(msg, '');
    try {
      await api('/diario/run', {
        method: 'POST',
        body: JSON.stringify({ date: $('#dia-date').value, send: $('#dia-send').checked }),
      });
      await load();
    } catch (err) {
      flash(msg, err.message);
      if (err.code === 'DIARIO_EXTRA_REQUIRED') {
        if (err.data?.quota && state) state.quota = err.data.quota;
        renderQuota(true);
      }
    }
  });

  $('#dia-list').addEventListener('click', onEditionAction);
  $('#dia-extra-buy')?.addEventListener('click', buyExtra);
  // Pagamento confirmado (app.js): recarrega cota e créditos.
  window.addEventListener('mw:diario-refresh', () => {
    if (visible) load().catch(() => {});
  });

  $('#dia-orgs-chips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-org-remove]');
    if (!btn) return;
    e.preventDefault();
    const idx = Number(btn.dataset.orgRemove);
    const cur = selectedOrgs();
    if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return;
    setSelectedOrgs(cur.filter((_, i) => i !== idx));
  });

  $('#dia-org-pick').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    addOrgFromPick(v);
    e.target.value = '';
  });

  $('#dia-cfg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#dia-cfg-msg');
    const body = {
      orgs: selectedOrgs(),
      keywords: lines($('#dia-keywords').value),
      auto: $('#dia-auto').checked,
      time: $('#dia-time').value,
      days: [...document.querySelectorAll('#dia-days input:checked')].map((i) => Number(i.value)),
      sendEmail: $('#dia-send-email').checked,
      sendTrecho: $('#dia-trecho').checked,
      sendCompleto: $('#dia-completo')?.checked !== false,
      emailTo: $('#dia-email-to').value,
    };
    try {
      const r = await api('/diario/config', { method: 'PUT', body: JSON.stringify(body) });
      fillConfig(r.config);
      state.config = r.config;
      renderStatus();
      flash(msg, 'Salvo.', true);
    } catch (err) {
      flash(msg, err.message);
    }
  });

  $('#dia-test-email').addEventListener('click', async (e) => {
    const msg = $('#dia-cfg-msg');
    e.target.disabled = true;
    try {
      const r = await api('/diario/test-email', { method: 'POST', body: '{}' });
      flash(msg, `E-mail de teste enviado para ${r.to.join(', ')}. Salve antes se mudou os destinatários.`, true);
    } catch (err) {
      flash(msg, err.message);
    } finally {
      e.target.disabled = false;
    }
  });
}

export function initDiario(apiFn) {
  if (api) return;
  api = apiFn;
  bind();
}

export function showDiario() {
  visible = true;
  load().catch((err) => flash($('#dia-msg'), err.message));
}

export function hideDiario() {
  visible = false;
  clearTimeout(timer);
}
