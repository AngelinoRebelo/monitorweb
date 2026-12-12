import { initDiario, showDiario, hideDiario } from './diario.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  form: $('#monitor-form'),
  monitors: $('#monitors'),
  live: $('#live-pill'),
  btnNotify: $('#btn-notify'),
  btnInstall: $('#btn-install'),
  btnLogout: $('#btn-logout'),
  navAdmin: $('#nav-admin'),
  navBilling: $('#nav-billing'),
  userEmail: $('#user-email'),
  quotaHint: $('#quota-hint'),
  notifyStatus: $('#notify-status'),
  btnBrowserNotify: $('#btn-browser-notify'),
  btnDesktopNotify: $('#btn-desktop-notify'),
  btnEmailNotify: $('#btn-email-notify'),
  emailNotifyBox: $('#email-notify-box'),
  emailNotifyStatus: $('#email-notify-status'),
  plansGrid: $('#plans-grid'),
  billingStatus: $('#billing-status'),
  billingFlash: $('#billing-flash'),
  billingAdminFlash: $('#billing-admin-flash'),
  pixDialog: $('#pix-dialog'),
  pixTitle: $('#pix-title'),
  pixSummary: $('#pix-summary'),
  pixClose: $('#pix-close'),
  pixQrImg: $('#pix-qr-img'),
  pixWaiting: $('#pix-waiting'),
  pixCopyCode: $('#pix-copy-code'),
  pixCopyBtn: $('#pix-copy-btn'),
  pixStatus: $('#pix-status'),
  payPixPane: $('#pay-pix-pane'),
  payCardPane: $('#pay-card-pane'),
  cardPayStatus: $('#card-pay-status'),
  cardBrickContainer: $('#cardPaymentBrick_container'),
  payOpLabel: $('#pay-op-label'),
  payOpDesc: $('#pay-op-desc'),
  payOpDetails: $('#pay-op-details'),
  emailPlansDialog: $('#email-plans-dialog'),
  emailPlansClose: $('#email-plans-close'),
  emailPlansGo: $('#email-plans-go'),
  mpConfigForm: $('#mp-config-form'),
  mpAccessToken: $('#mp-access-token'),
  mpPublicKey: $('#mp-public-key'),
  mpWebhookSecret: $('#mp-webhook-secret'),
  mpEnabled: $('#mp-enabled'),
  trialConfigForm: $('#trial-config-form'),
  billingTrialDays: $('#billing-trial-days'),
  billingTrialEmails: $('#billing-trial-emails'),
  billingTrialSites: $('#billing-trial-sites'),
  mpWebhookUrl: $('#mp-webhook-url'),
  reconcileForm: $('#reconcile-form'),
  mpReconcileId: $('#mp-reconcile-id'),
  plansAdminForm: $('#plans-admin-form'),
  plansAdminList: $('#plans-admin-list'),
  btnAddPlan: $('#btn-add-plan'),
  billingPaymentsList: $('#billing-payments-list'),
  diffDialog: $('#diff-dialog'),
  diffTitle: $('#diff-title'),
  diffSummary: $('#diff-summary'),
  diffView: $('#diff-view'),
  diffClose: $('#diff-close'),
  editMonitorDialog: $('#edit-monitor-dialog'),
  editMonitorForm: $('#edit-monitor-form'),
  editMonitorClose: $('#edit-monitor-close'),
  editMonitorCancel: $('#edit-monitor-cancel'),
  editMonitorError: $('#edit-monitor-error'),
  editId: $('#edit-id'),
  editName: $('#edit-name'),
  editUrl: $('#edit-url'),
  editIntervalSeconds: $('#edit-intervalSeconds'),
  editSelector: $('#edit-selector'),
  pickerDialog: $('#picker-dialog'),
  pickerClose: $('#picker-close'),
  pickerFrame: $('#picker-frame'),
  pickerLoading: $('#picker-loading'),
  pickerSelector: $('#picker-selector'),
  pickerSample: $('#picker-sample'),
  pickerApply: $('#picker-apply'),
  pickerReload: $('#picker-reload'),
  btnPickRegion: $('#btn-pick-region'),
  btnClearSelector: $('#btn-clear-selector'),
  selectorHint: $('#selector-hint'),
  viewTitle: $('#view-title'),
  dashStats: $('#dash-stats'),
  dashFeed: $('#dash-feed'),
  usersList: $('#users-list'),
  adminFlash: $('#admin-flash'),
  mailStatus: $('#mail-status'),
};

let deferredInstall = null;
let browserNotifyEnabled = true;
let desktopNotifyEnabled = true;
let cachedMonitors = [];
let cachedEvents = [];
let currentUser = null;
let currentView = 'dashboard';
let cachedUsers = [];
let cachedPlans = [];
let cachedTrialMaxMonitors = 5;
let cachedBillingUsers = [];
const expandedIds = new Set();
const expandedDashIds = new Set();
let monitorFilter = 'all'; // 'all' | 'favorites'

const VIEW_TITLES = {
  dashboard: 'Painel',
  monitors: 'Monitores',
  diario: 'Diário Oficial',
  'diario-offer': 'Diário Oficial',
  billing: 'Planos',
  admin: 'Admin',
  'billing-admin': 'Cobranças',
};

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 401 && !path.startsWith('/auth/')) {
    window.location.href = '/login.html';
    throw new Error('Não autenticado');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 402 && data.code === 'PAYMENT_REQUIRED') {
    if (currentUser) currentUser = { ...currentUser, accessRestricted: true };
    enforceAccessGate();
    const err = new Error(data.error || 'Pagamento necessário');
    err.code = 'PAYMENT_REQUIRED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || `Erro ${res.status}`);
    err.code = data.code;
    err.data = data;
    throw err;
  }
  return data;
}

function enforceAccessGate() {
  if (!currentUser?.accessRestricted || currentUser?.role === 'admin') {
    document.body.classList.remove('access-restricted');
    return;
  }
  document.body.classList.add('access-restricted');
  const diarioViews = ['diario-offer', ...(currentUser?.diarioAccess ? ['diario'] : [])];
  if (currentView !== 'billing' && !diarioViews.includes(currentView)) setView('billing');
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function monitorIntervalSeconds(m) {
  const sec = Number(m?.intervalSeconds);
  const floor = userMinIntervalSeconds();
  if (Number.isFinite(sec) && sec > 0) return Math.max(floor, Math.floor(sec));
  const min = Number(m?.intervalMinutes);
  if (Number.isFinite(min) && min > 0) return Math.max(floor, Math.floor(min * 60));
  return 300;
}

function userMinIntervalSeconds() {
  const n = Number(currentUser?.minIntervalSeconds);
  if (currentUser?.role === 'admin') return 5;
  if (Number.isFinite(n) && n > 0) return Math.max(5, Math.floor(n));
  return 30;
}

function syncIntervalInputs() {
  const min = userMinIntervalSeconds();
  const inputs = [$('#intervalSeconds'), els.editIntervalSeconds].filter(Boolean);
  for (const el of inputs) {
    el.min = String(min);
    el.step = '5';
    el.title =
      min <= 5
        ? 'Mínimo 5 segundos (liberado)'
        : `Mínimo ${min}s (admin pode liberar até 5s)`;
    const cur = Number(el.value);
    if (!Number.isFinite(cur) || cur < min) el.value = String(Math.max(min, 300));
  }
}

function formatIntervalLabel(m) {
  const sec = monitorIntervalSeconds(m);
  if (sec < 60) return `${sec} s`;
  if (sec % 60 === 0) return `${sec / 60} min`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins} min ${rem} s`;
}

function statusLabel(status) {
  return (
    {
      ok: 'ok',
      changed: 'mudou',
      error: 'erro',
      pending: 'aguardando',
    }[status] || status || '—'
  );
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("'", '&#39;');
}

function ts(value) {
  const n = Date.parse(value || '');
  return Number.isFinite(n) ? n : 0;
}

function sortMonitors(monitors) {
  return [...monitors].sort((a, b) => {
    const fav = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    if (fav) return fav;
    const byChange = ts(b.lastChangedAt) - ts(a.lastChangedAt);
    if (byChange) return byChange;
    const byCheck = ts(b.lastCheckedAt) - ts(a.lastCheckedAt);
    if (byCheck) return byCheck;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

function eventsForMonitor(monitorId) {
  return cachedEvents.filter((e) => e.monitorId === monitorId);
}

function changesLabel(count) {
  if (count === 1) return '1 alteração';
  return `${count} alterações`;
}

function setView(view) {
  const diarioOk = view === 'diario-offer' || (view === 'diario' && currentUser?.diarioAccess);
  if (currentUser?.accessRestricted && currentUser?.role !== 'admin' && view !== 'billing' && !diarioOk) {
    view = 'billing';
  }
  if ((view === 'admin' || view === 'billing-admin') && currentUser?.role !== 'admin') {
    view = 'dashboard';
  }
  if (view === 'diario' && !currentUser?.diarioAccess) view = 'diario-offer';
  currentView = view;
  if (location.hash.replace('#', '').split('?')[0] !== view) {
    history.replaceState(null, '', `#${view}`);
  }
  document.querySelectorAll('.side-link, .side-offer').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === view);
  });
  document.querySelectorAll('.view').forEach((section) => {
    const active = section.id === `view-${view}`;
    section.classList.toggle('is-active', active);
  });
  if (els.viewTitle) els.viewTitle.textContent = VIEW_TITLES[view] || view;
  const mTitle = document.getElementById('m-view-title');
  if (mTitle) mTitle.textContent = VIEW_TITLES[view] || view;
  setMobileMenu(false);
  window.scrollTo(0, 0);
  if (view === 'admin') refreshAdmin().catch((err) => adminFlash(err.message, true));
  if (view === 'billing' || view === 'diario-offer') refreshBilling().catch(console.error);
  if (view === 'billing-admin') {
    refreshBillingAdmin().catch((err) => billingAdminFlash(err.message, true));
  }
  if (view === 'dashboard') renderDashboard();
  if (view === 'diario') showDiario();
  else hideDiario();
}

// Botão flutuante do celular: leva ao formulário de novo monitor.
document.getElementById('m-fab-new-monitor')?.addEventListener('click', () => {
  const form = document.querySelector('#view-monitors .form-panel');
  form?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => document.getElementById('url')?.focus({ preventScroll: true }), 350);
});

// ---------------------------------------------------------------- menu do celular
// No celular a conta (Alertas, App, Sair) e as telas de admin ficam numa gaveta inferior.
function setMobileMenu(open) {
  document.body.classList.toggle('m-sheet-open', open);
  document.getElementById('btn-m-menu')?.setAttribute('aria-expanded', open ? 'true' : 'false');
}
document.getElementById('btn-m-menu')?.addEventListener('click', () =>
  setMobileMenu(!document.body.classList.contains('m-sheet-open'))
);
document.getElementById('m-backdrop')?.addEventListener('click', () => setMobileMenu(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setMobileMenu(false);
});
document.getElementById('account-actions')?.addEventListener('click', (e) => {
  if (e.target.closest('a, button')) setTimeout(() => setMobileMenu(false), 120);
});

function emailNotifyLabel(status) {
  return (
    {
      off: 'Desativado',
      pending: 'Aguardando aprovação do admin',
      approved: 'Aprovado — e-mails ativos',
    }[status] || status
  );
}

function hasPaidEmailAccess(user = currentUser) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.emailNotifyAllowed === true) return true;
  const billing = user.billing || {};
  return (
    billing.entitled === true &&
    (billing.source === 'paid' || billing.source === 'permanent' || billing.source === 'admin')
  );
}

function syncEmailNotifyUi(user) {
  if (!els.emailNotifyBox) return;
  els.emailNotifyBox.hidden = false;
  const billing = user?.billing || {};
  const emailOk = hasPaidEmailAccess(user);
  const status = user?.emailNotifyStatus || 'off';
  const dailyLimit = user?.emailNotifyDailyLimit ?? 10;
  const sentToday = user?.emailNotifySentToday ?? 0;
  const emailOn = emailOk && status === 'approved';

  if (els.btnEmailNotify) {
    els.btnEmailNotify.classList.toggle('is-locked', !emailOk);
    els.btnEmailNotify.classList.toggle('is-on', emailOn);
    els.btnEmailNotify.classList.toggle('is-off', emailOk && !emailOn);
    els.btnEmailNotify.setAttribute('aria-checked', emailOn ? 'true' : 'false');
  }

  if (els.btnBrowserNotify) {
    els.btnBrowserNotify.classList.toggle('is-on', browserNotifyEnabled);
    els.btnBrowserNotify.classList.toggle('is-off', !browserNotifyEnabled);
    els.btnBrowserNotify.setAttribute('aria-checked', browserNotifyEnabled ? 'true' : 'false');
  }
  if (els.btnDesktopNotify) {
    els.btnDesktopNotify.classList.toggle('is-on', desktopNotifyEnabled);
    els.btnDesktopNotify.classList.toggle('is-off', !desktopNotifyEnabled);
    els.btnDesktopNotify.setAttribute('aria-checked', desktopNotifyEnabled ? 'true' : 'false');
  }

  updateNotifyUi();

  if (els.emailNotifyStatus) {
    if (!emailOk) {
      els.emailNotifyStatus.textContent =
        billing.status === 'trial'
          ? `Trial ativo até ${formatDate(billing.expiresAt)}. E-mail só em planos pagos — toque na chave para ver os planos.`
          : 'Somente planos pagos enviam alertas por e-mail. Toque na chave para escolher um plano.';
      els.emailNotifyStatus.classList.add('warn-text');
    } else {
      els.emailNotifyStatus.textContent = `Plano ativo${
        billing.expiresAt ? ` até ${formatDate(billing.expiresAt)}` : ''
      } · Limite hoje: ${sentToday}/${dailyLimit}${
        emailOn ? ' · e-mail ligado' : ' · ative a chave para receber e-mail'
      }`;
      els.emailNotifyStatus.classList.remove('warn-text');
    }
  }

  if (els.billingStatus && user?.billing) {
    const map = {
      trial: 'Período gratuito',
      active: 'Assinatura ativa',
      expired: 'Expirado',
      inactive: 'Cobrança desativada',
    };
    els.billingStatus.textContent = `${map[billing.status] || billing.status || '—'}${
      billing.expiresAt ? ` · válido até ${formatDate(billing.expiresAt)}` : ''
    }`;
  }
}

function syncQuotaUi(quota) {
  if (!els.quotaHint || !quota) return;
  els.quotaHint.hidden = false;
  els.quotaHint.textContent = `Sites: ${quota.used} de ${quota.maxMonitors} disponíveis.`;
}

/** Mostra o Diário para quem tem acesso e a oferta para quem ainda não tem. */
function syncDiarioNav(user = currentUser) {
  const has = Boolean(user?.diarioAccess);
  $('#nav-diario')?.classList.toggle('hidden', !has);
  $('#nav-diario-offer')?.classList.toggle('hidden', has || !user);
  if (has) initDiario(api);
  syncDiarioPromo(user);
}

// Destaque do Diário no Painel para quem ainda não tem; dispensado por 15 dias no ×.
const DO_PROMO_KEY = 'mw-do-promo-until';
function syncDiarioPromo(user = currentUser) {
  const box = document.getElementById('do-promo');
  if (!box) return;
  const snoozed = Number(localStorage.getItem(DO_PROMO_KEY) || 0) > Date.now();
  box.hidden = !user || Boolean(user.diarioAccess) || snoozed;
}
document.getElementById('do-promo-cta')?.addEventListener('click', () => setView('diario-offer'));
document.getElementById('do-promo-close')?.addEventListener('click', () => {
  localStorage.setItem(DO_PROMO_KEY, String(Date.now() + 15 * 24 * 60 * 60 * 1000));
  syncDiarioPromo();
});

function applyAccountUser(user) {
  if (!user?.id) return;
  const idx = cachedUsers.findIndex((u) => u.id === user.id);
  if (idx >= 0) {
    const prev = cachedUsers[idx];
    cachedUsers[idx] = {
      ...prev,
      ...user,
      // PATCH não devolve monitores — preserva a lista já carregada.
      monitors: Array.isArray(user.monitors) ? user.monitors : prev.monitors,
    };
  } else if (currentUser?.role === 'admin') cachedUsers = [...cachedUsers, user];

  if (currentUser?.id === user.id) {
    const hadDiario = Boolean(currentUser?.diarioAccess);
    currentUser = { ...currentUser, ...user };
    syncDiarioNav(currentUser);
    if (!hadDiario && currentUser.diarioAccess && currentView === 'diario-offer') setView('diario');
    if (currentView === 'diario-offer') renderDiarioOffer();
    syncEmailNotifyUi(currentUser);
    syncIntervalInputs();
    enforceAccessGate();
    if (els.quotaHint && user.maxMonitors != null && user.monitorCount != null) {
      syncQuotaUi({ used: user.monitorCount, maxMonitors: user.maxMonitors });
    }
    if (currentView === 'billing') renderPlans(cachedPlans);
  }

  if (currentView === 'admin' && currentUser?.role === 'admin') {
    renderUsers(cachedUsers);
  }
}

async function refreshSessionUi() {
  window.dispatchEvent(new CustomEvent('mw:diario-refresh'));
  try {
    const me = await api('/auth/me');
    const hadDiario = Boolean(currentUser?.diarioAccess);
    currentUser = me.user;
    syncDiarioNav(currentUser);
    // Pagou o Diário com a oferta aberta: leva direto para a ferramenta.
    if (!hadDiario && currentUser?.diarioAccess && currentView === 'diario-offer') setView('diario');
    syncEmailNotifyUi(currentUser);
    syncIntervalInputs();
    if (me.user?.accessRestricted && me.user?.role !== 'admin') {
      enforceAccessGate();
      return;
    }
    document.body.classList.remove('access-restricted');
    syncQuotaUi(me.quota);
  } catch {
    /* ignore */
  }
}

function updateNotifyUi() {
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const map = {
    granted: 'concedida',
    denied: 'negada',
    default: 'ainda não pedida',
    unsupported: 'não suportada neste navegador',
  };
  if (els.notifyStatus) {
    els.notifyStatus.textContent = `Permissão do navegador: ${map[perm] || perm}`;
  }
  if (els.btnNotify) {
    const prefOn = browserNotifyEnabled || desktopNotifyEnabled;
    const permOk =
      perm === 'granted' || nativeNotifyReady || (isNativeApp() && nativeNotifyReady);
    // Preferência ligada = ON (mesmo antes da permissão; o clique desliga de propósito).
    const on = prefOn && (permOk || perm === 'default' || perm === 'unsupported');
    const stateEl = document.getElementById('btn-notify-state');
    if (stateEl) stateEl.textContent = on ? 'ON' : 'OFF';
    els.btnNotify.classList.toggle('is-live', on);
    els.btnNotify.setAttribute('aria-pressed', on ? 'true' : 'false');
    els.btnNotify.title = on
      ? 'Alertas ativos — clique para desativar'
      : 'Alertas desativados — clique para ativar';
  }
}

function isNativeApp() {
  try {
    return Boolean(window.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function nativeLocalNotifications() {
  return window.Capacitor?.Plugins?.LocalNotifications || null;
}

let nativeNotifyReady = false;

async function ensureNativeNotifyChannel() {
  const LN = nativeLocalNotifications();
  if (!LN?.createChannel) return;
  try {
    await LN.createChannel({
      id: 'monitorweb-alerts',
      name: 'Alertas MonitorWeb',
      description: 'Mudanças detectadas nos monitores',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
    });
  } catch {
    /* channel may already exist */
  }
}

async function enableNativeNotifications() {
  const LN = nativeLocalNotifications();
  if (!LN) return false;
  try {
    await ensureNativeNotifyChannel();
    const current = await LN.checkPermissions();
    let state = current?.display || current?.receive || 'prompt';
    if (state !== 'granted') {
      const req = await LN.requestPermissions();
      state = req?.display || req?.receive || state;
    }
    nativeNotifyReady = state === 'granted';
    updateNotifyUi();
    return nativeNotifyReady;
  } catch (err) {
    console.warn('[notify] native permission failed', err);
    return false;
  }
}

async function showNativeLocalNotification(payload) {
  const LN = nativeLocalNotifications();
  if (!LN || !browserNotifyEnabled) return false;
  try {
    if (!nativeNotifyReady) {
      const ok = await enableNativeNotifications();
      if (!ok) return false;
    }
    await ensureNativeNotifyChannel();
    const id = Math.floor(Date.now() % 100000);
    await LN.schedule({
      notifications: [
        {
          id,
          title: payload.title || 'MonitorWeb',
          body: payload.body || 'Mudança detectada',
          channelId: 'monitorweb-alerts',
          extra: { url: payload.url || '/' },
          schedule: { at: new Date(Date.now() + 250) },
        },
      ],
    });
    return true;
  } catch (err) {
    console.warn('[notify] local schedule failed', err);
    return false;
  }
}

async function enableBrowserNotifications() {
  if (isNativeApp()) {
    const nativeOk = await enableNativeNotifications();
    if (nativeOk) return true;
  }
  if (!('Notification' in window)) {
    if (!isNativeApp()) alert('Este navegador não suporta notificações.');
    return false;
  }
  const perm = await Notification.requestPermission();
  updateNotifyUi();
  return perm === 'granted';
}

function showBrowserNotification(payload) {
  if (!browserNotifyEnabled) return;

  if (isNativeApp()) {
    void showNativeLocalNotification(payload);
  }

  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const n = new Notification(payload.title || 'MonitorWeb', {
    body: payload.body || 'Mudança detectada',
    icon: '/icon.png',
    badge: '/icon.png',
    tag: payload.event?.id || payload.monitor?.id || 'monitorweb',
    data: { url: payload.url },
  });
  n.onclick = () => {
    window.focus();
    if (payload.url) window.open(payload.url, '_blank');
    n.close();
  };
}

function bootMobileAppChrome() {
  const native = isNativeApp();
  document.body.classList.toggle('is-native-app', native);
  document.body.classList.toggle('is-web-app', !native);
  const narrow = window.matchMedia('(max-width: 900px)');
  const syncNarrow = () => document.body.classList.toggle('is-mobile-layout', narrow.matches);
  syncNarrow();
  narrow.addEventListener?.('change', syncNarrow);
  if (native) {
    void enableNativeNotifications();
    const LN = nativeLocalNotifications();
    LN?.addListener?.('localNotificationActionPerformed', (event) => {
      const url = event?.notification?.extra?.url;
      if (url) {
        try {
          window.open(url, '_blank');
        } catch {
          /* ignore */
        }
      }
      setView('dashboard');
    });
  }
}

function renderEventItem(e) {
  return `
    <article class="event" data-event-id="${e.id}">
      <div class="event-main">
        <p class="event-time">${formatDate(e.createdAt)}</p>
        <p class="event-summary">${escapeHtml(e.summary || 'Alteração detectada')}</p>
      </div>
      <div class="actions">
        <button class="btn small" data-action="diff" type="button">Ver diff</button>
        <a class="btn small ghost" href="${escapeAttr(e.url)}" target="_blank" rel="noopener">Abrir página</a>
      </div>
    </article>`;
}

function renderMonitors(monitors) {
  const ordered = sortMonitors(monitors);
  cachedMonitors = ordered;
  const visible =
    monitorFilter === 'favorites' ? ordered.filter((m) => m.favorite) : ordered;

  document.querySelectorAll('[data-monitor-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.monitorFilter === monitorFilter);
  });

  if (!ordered.length) {
    els.monitors.innerHTML = `<p class="empty">Nenhum monitor ainda. Adicione a primeira URL ao lado.</p>`;
    return;
  }
  if (!visible.length) {
    els.monitors.innerHTML = `<p class="empty">Nenhum favorito ainda. Clique na estrela de um monitor para marcar.</p>`;
    return;
  }

  const showUpgradePromo = !hasPaidEmailAccess(currentUser) && visible.length >= 2;
  const cardsHtml = visible
    .map((m, index) => {
      const open = expandedIds.has(m.id);
      const events = eventsForMonitor(m.id);
      const fav = Boolean(m.favorite);
      const card = `
      <article class="card accordion ${open ? 'is-open' : ''}${fav ? ' is-favorite' : ''}" data-id="${m.id}">
        <div class="accordion-head">
          <button
            type="button"
            class="fav-btn${fav ? ' is-on' : ''}"
            data-action="favorite"
            aria-pressed="${fav}"
            title="${fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}"
            aria-label="${fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}"
          >★</button>
          <button type="button" class="accordion-trigger" data-action="toggle-expand" aria-expanded="${open}">
            <span class="chevron" aria-hidden="true"></span>
            <span class="accordion-title">
              <strong>${escapeHtml(m.name)}</strong>
              <span class="accordion-meta">${changesLabel(events.length)}</span>
            </span>
            <span class="status ${escapeAttr(m.lastStatus || 'pending')}">${statusLabel(m.lastStatus)}</span>
          </button>
        </div>

        <div class="accordion-summary">
          <p class="meta"><a href="${escapeAttr(m.url)}" target="_blank" rel="noopener">${escapeHtml(m.url)}</a></p>
          <p class="meta">A cada ${formatIntervalLabel(m)}${m.selector ? ` · seletor <code>${escapeHtml(m.selector)}</code>` : ''}${m.lastContentKind ? ` · fonte <code>${escapeHtml(m.lastContentKind)}</code>` : ''}${
            m.pendingHashCount
              ? ` · confirmando ${Number(m.pendingHashCount)}/2`
              : ''
          }</p>
          ${m.lastSourceUrl && m.lastSourceUrl !== m.url ? `<p class="meta">API: <a href="${escapeAttr(m.lastSourceUrl)}" target="_blank" rel="noopener">${escapeHtml(m.lastSourceUrl)}</a></p>` : ''}
          <p class="meta">Última alteração ${formatDate(m.lastChangedAt)}</p>
          <p class="meta">Última checagem ${formatDate(m.lastCheckedAt)}</p>
          ${
            m.lastError
              ? `<p class="meta${m.lastStatus === 'error' ? ' warn-text' : ''}">${
                  m.lastStatus === 'error' ? 'Aviso: ' : ''
                }${escapeHtml(m.lastError)}</p>`
              : ''
          }
          <div class="actions actions-table">
            <button class="btn small" data-action="check" type="button">Verificar agora</button>
            <button class="btn small" data-action="edit" type="button">Editar</button>
            <button class="btn small" data-action="toggle" type="button">${m.enabled ? 'Pausar' : 'Ativar'}</button>
            <button class="btn small danger" data-action="delete" type="button">Excluir</button>
          </div>
        </div>

        <div class="accordion-panel" ${open ? '' : 'hidden'}>
          <h4 class="history-title">Alterações deste site</h4>
          ${
            events.length
              ? `<div class="events">${events.map(renderEventItem).join('')}</div>`
              : `<p class="empty">Nenhuma alteração registrada ainda para este site.</p>`
          }
        </div>
      </article>`;
      if (showUpgradePromo && index === 1) {
        return (
          card +
          `
      <aside class="upgrade-promo" role="note">
        <p>
          Para cadastrar mais sites e receber por e-mail suas notificações, escolha um de nossos planos.
        </p>
        <button type="button" class="btn primary" data-action="go-plans">Ver planos e pagar</button>
      </aside>`
        );
      }
      return card;
    })
    .join('');

  els.monitors.innerHTML = cardsHtml;
}

function renderDashboard() {
  if (!els.dashFeed || !els.dashStats) return;
  const changed = cachedMonitors.filter((m) => m.lastChangedAt).length;
  const errors = cachedMonitors.filter((m) => m.lastStatus === 'error').length;
  const recent = [...cachedEvents].sort((a, b) => ts(b.createdAt) - ts(a.createdAt)).slice(0, 40);

  els.dashStats.innerHTML = `
    <article class="stat-card"><p class="stat-label">Monitores</p><p class="stat-value">${cachedMonitors.length}</p></article>
    <article class="stat-card"><p class="stat-label">Com alteração</p><p class="stat-value">${changed}</p></article>
    <article class="stat-card"><p class="stat-label">Com erro</p><p class="stat-value">${errors}</p></article>
    <article class="stat-card"><p class="stat-label">Eventos recentes</p><p class="stat-value">${recent.length}</p></article>
  `;

  if (!recent.length) {
    els.dashFeed.innerHTML = `<p class="empty">Nenhuma alteração registrada ainda.</p>`;
    return;
  }

  const groups = new Map();
  for (const e of recent) {
    const key = e.monitorId || e.monitorName || e.id;
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        name: e.monitorName || 'Monitor',
        url: e.url || '',
        events: [],
      });
    }
    groups.get(key).events.push(e);
  }

  const ordered = [...groups.values()].sort(
    (a, b) => ts(b.events[0]?.createdAt) - ts(a.events[0]?.createdAt)
  );

  els.dashFeed.innerHTML = ordered
    .map((group) => {
      const open = expandedDashIds.has(group.id);
      const latest = group.events[0];
      const mon = cachedMonitors.find((m) => m.id === group.id);
      const favMark = mon?.favorite
        ? '<span class="fav-mark" title="Favorito" aria-label="Favorito">★</span> '
        : '';
      return `
      <article class="card accordion dash-group ${open ? 'is-open' : ''}${mon?.favorite ? ' is-favorite' : ''}" data-dash-id="${escapeAttr(group.id)}">
        <button type="button" class="accordion-trigger" data-action="toggle-dash" aria-expanded="${open}">
          <span class="chevron" aria-hidden="true"></span>
          <span class="accordion-title">
            <strong>${favMark}${escapeHtml(group.name)}</strong>
            <span class="accordion-meta">${changesLabel(group.events.length)} · última ${formatDate(latest?.createdAt)}</span>
          </span>
        </button>
        <div class="accordion-summary">
          <p class="event-summary">${escapeHtml(latest?.summary || 'Alteração detectada')}</p>
          ${group.url ? `<p class="meta"><a href="${escapeAttr(group.url)}" target="_blank" rel="noopener">${escapeHtml(group.url)}</a></p>` : ''}
        </div>
        <div class="accordion-panel" ${open ? '' : 'hidden'}>
          <div class="events">
            ${group.events
              .map(
                (e) => `
              <article class="event" data-event-id="${escapeAttr(e.id)}">
                <div class="event-main">
                  <p class="event-time">${formatDate(e.createdAt)}</p>
                  <p class="event-summary">${escapeHtml(e.summary || 'Alteração detectada')}</p>
                </div>
                <div class="actions">
                  <button class="btn small" data-action="diff" type="button">Ver diff</button>
                  <a class="btn small ghost" href="${escapeAttr(e.url)}" target="_blank" rel="noopener">Abrir</a>
                </div>
              </article>`
              )
              .join('')}
          </div>
        </div>
      </article>`;
    })
    .join('');
}

function originLabel(event) {
  const page = event.url || '';
  const source = event.sourceUrl || page;
  const fromApi = source && page && source !== page;
  if (fromApi) {
    return `
      <div class="change-origin">
        <p><span>Página monitorada</span> <a href="${escapeAttr(page)}" target="_blank" rel="noopener">${escapeHtml(page)}</a></p>
        <p><span>Origem dos dados</span> <a href="${escapeAttr(source)}" target="_blank" rel="noopener">${escapeHtml(source)}</a></p>
      </div>`;
  }
  return `
    <div class="change-origin">
      <p><span>Origem</span> <a href="${escapeAttr(source || page)}" target="_blank" rel="noopener">${escapeHtml(source || page || '—')}</a></p>
    </div>`;
}

function collectSide(changes, side) {
  const blocks = [];
  for (const group of changes || []) {
    const lines = [];
    for (const item of group.items || []) {
      const value = side === 'before' ? item.from : item.to;
      if (value == null || value === '') continue;
      if (item.label === 'Antes' || item.label === 'Depois') lines.push(String(value));
      else lines.push(`${item.label}: ${value}`);
    }
    if (lines.length) blocks.push({ title: group.title, lines });
  }
  return blocks;
}

function renderSide(title, blocks, side) {
  const body = blocks.length
    ? blocks
        .map(
          (block) => `
        <article class="side-card">
          <h4>${escapeHtml(block.title)}</h4>
          <ul>${block.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
        </article>`
        )
        .join('')
    : `<p class="empty">Sem alterações neste lado.</p>`;

  return `
    <section class="diff-pane diff-pane--${side}">
      <header class="diff-pane__head">${title}</header>
      <div class="diff-pane__body">${body}</div>
    </section>`;
}

function openDiff(event) {
  const changes = Array.isArray(event.changes) ? event.changes : [];
  els.diffTitle.textContent = `${event.monitorName} · ${formatDate(event.createdAt)}`;
  els.diffSummary.textContent = event.summary || 'Alterações detectadas';

  const beforeBlocks = collectSide(changes, 'before');
  const afterBlocks = collectSide(changes, 'after');

  if (!beforeBlocks.length && !afterBlocks.length) {
    els.diffView.innerHTML = `${originLabel(event)}<p class="empty">Não há detalhes legíveis para esta alteração.</p>`;
  } else {
    els.diffView.innerHTML = `
      ${originLabel(event)}
      <div class="diff-compare">
        ${renderSide('Antes', beforeBlocks, 'before')}
        ${renderSide('Depois', afterBlocks, 'after')}
      </div>`;
  }
  els.diffDialog.showModal();
}

async function refresh() {
  const [monitors, events, settings] = await Promise.all([
    api('/monitors'),
    api('/events?limit=100'),
    api('/settings'),
  ]);
  cachedEvents = events;
  renderMonitors(monitors);
  renderDashboard();
  browserNotifyEnabled = settings.browserNotifications !== false;
  desktopNotifyEnabled = settings.desktopNotifications !== false;
  syncEmailNotifyUi(currentUser);
  updateNotifyUi();
  // Alertas ligados por padrão: pede permissão automaticamente na primeira visita.
  if (browserNotifyEnabled || desktopNotifyEnabled) {
    void ensureAlertsEnabledByDefault();
  }
}

let alertsBootstrapped = false;
async function ensureAlertsEnabledByDefault() {
  if (alertsBootstrapped) return;
  alertsBootstrapped = true;
  try {
    if (isNativeApp()) {
      await enableNativeNotifications();
      return;
    }
    if (!('Notification' in window)) {
      updateNotifyUi();
      return;
    }
    if (Notification.permission === 'default') {
      await enableBrowserNotifications();
    } else {
      updateNotifyUi();
    }
  } catch {
    updateNotifyUi();
  }
}

function renderAdminUserMonitors(u) {
  const monitors = Array.isArray(u.monitors) ? u.monitors : [];
  if (!monitors.length) {
    return `<div class="admin-user-monitors">
      <h4 class="admin-monitors-title">Sites cadastrados</h4>
      <p class="meta empty">Nenhum site cadastrado por este usuário.</p>
    </div>`;
  }
  const rows = monitors
    .map((m) => {
      const interval = formatIntervalLabel(m);
      const sel = m.selector ? escapeHtml(m.selector) : 'página inteira';
      const kind = m.lastContentKind ? escapeHtml(m.lastContentKind) : '—';
      const err = m.lastError
        ? `<p class="meta warn-text admin-monitor-error">${escapeHtml(m.lastError)}</p>`
        : '';
      return `
      <tr>
        <td>
          <strong>${escapeHtml(m.name || 'Sem nome')}</strong>
          ${m.favorite ? ' <span class="admin-fav" title="Favorito">★</span>' : ''}
          <p class="meta"><a href="${escapeAttr(m.url)}" target="_blank" rel="noopener">${escapeHtml(m.url)}</a></p>
          ${err}
        </td>
        <td>${interval}</td>
        <td><code>${sel}</code></td>
        <td>
          <span class="status ${escapeAttr(m.lastStatus || 'pending')}">${statusLabel(m.lastStatus)}</span>
          <p class="meta">${m.enabled === false ? 'pausado' : 'ativo'}</p>
        </td>
        <td>
          <p class="meta">Checagem ${formatDate(m.lastCheckedAt)}</p>
          <p class="meta">Alteração ${formatDate(m.lastChangedAt)}</p>
          <p class="meta">Fonte ${kind}</p>
        </td>
      </tr>`;
    })
    .join('');
  return `
    <div class="admin-user-monitors">
      <h4 class="admin-monitors-title">Sites cadastrados (${monitors.length})</h4>
      <div class="admin-monitors-wrap">
        <table class="admin-monitors-table">
          <thead>
            <tr>
              <th>Site</th>
              <th>Intervalo</th>
              <th>Seletor</th>
              <th>Status</th>
              <th>Últimas</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

function adminFlash(message, isError = false) {
  if (!els.adminFlash) return;
  els.adminFlash.hidden = false;
  els.adminFlash.textContent = message;
  els.adminFlash.classList.toggle('warn-text', isError);
}

const ADM_TABS = [
  ['assinatura', 'Assinatura'],
  ['limites', 'Limites'],
  ['email', 'E-mail'],
  ['acessos', 'Acessos'],
  ['sites', 'Sites'],
  ['conta', 'Conta'],
];
let selectedAdminUserId = null;
let adminUserTab = (() => {
  try {
    return localStorage.getItem('mw-admin-tab') || 'assinatura';
  } catch {
    return 'assinatura';
  }
})();
let adminFilter = 'all';
let adminPlanLabels = {};

const BILLING_STATUS_LABEL = {
  active: 'Ativa',
  trial: 'Período de teste',
  expired: 'Expirada',
  inactive: 'Cobrança desligada',
};

function userBillingSummary(u) {
  const b = u.billing || {};
  const permanent = u.billingPermanent === true || b.permanent === true;
  const plan = permanent
    ? 'Permanente'
    : b.source === 'trial' || b.status === 'trial'
      ? 'Teste grátis'
      : adminPlanLabels[b.planId || u.billingPlanId] || b.planId || u.billingPlanId || '—';
  const until = permanent ? 'sem vencimento' : b.expiresAt ? `até ${formatDate(b.expiresAt)}` : '—';
  return { b, permanent, plan, until, ok: Boolean(b.entitled) };
}

function userHasPending(u) {
  return u.resetPending || u.verifyPending || u.emailNotifyStatus === 'pending';
}

function filteredAdminUsers() {
  const q = String(document.getElementById('adm-search')?.value || '').trim().toLowerCase();
  return cachedUsers.filter((u) => {
    const ok = Boolean(u.billing?.entitled);
    if (adminFilter === 'ok' && !ok) return false;
    if (adminFilter === 'blocked' && ok) return false;
    if (adminFilter === 'pending' && !userHasPending(u)) return false;
    return !q || String(u.email || '').toLowerCase().includes(q);
  });
}

function renderAdminKpis() {
  const host = document.getElementById('adm-kpis');
  if (!host) return;
  const total = cachedUsers.length;
  const ok = cachedUsers.filter((u) => u.billing?.entitled).length;
  const trial = cachedUsers.filter((u) => u.billing?.status === 'trial').length;
  const pend = cachedUsers.filter(userHasPending).length;
  const kpi = (label, value, note = '', tone = '') =>
    `<div class="ba-kpi${tone ? ` is-${tone}` : ''}"><span class="ba-kpi-label">${label}</span><strong>${value}</strong>${
      note ? `<span class="ba-kpi-note">${note}</span>` : ''
    }</div>`;
  host.innerHTML = [
    kpi('Usuários', String(total), `${cachedUsers.filter((u) => u.active).length} contas ativas`),
    kpi('Assinaturas liberadas', String(ok), `${total - ok} bloqueada(s)`, ok ? 'ok' : ''),
    kpi('Em teste grátis', String(trial), 'período de teste'),
    kpi('Pendências', String(pend), pend ? 'e-mail ou senha aguardando' : 'nada aguardando', pend ? 'warn' : ''),
  ].join('');
}

function renderAdminDetail(u) {
  const { b, permanent, plan, until, ok } = userBillingSummary(u);
  const emailStatus = u.emailNotifyStatus || 'off';
  const sitesUsed = Number(u.monitorCount) || 0;
  const sitesMax = Number(u.maxMonitors) || 0;
  const mailUsed = Number(u.emailNotifySentToday) || 0;
  const mailMax = Number(u.emailNotifyDailyLimit ?? 10);
  const isAdmin = u.role === 'admin';
  const tab = ADM_TABS.some(([k]) => k === adminUserTab) ? adminUserTab : 'assinatura';
  const panel = (key, html) =>
    `<div class="adm-pane" data-adm-pane="${key}" role="tabpanel"${key === tab ? '' : ' hidden'}>${html}</div>`;
  const badge = (key) =>
    key === 'email' && emailStatus === 'pending'
      ? '<span class="ba-dot is-warn" title="Pedido aguardando"></span>'
      : key === 'conta' && (u.resetPending || u.verifyPending)
        ? `<span class="ba-dot is-warn" title="${u.verifyPending ? 'E-mail não confirmado' : 'Recuperação pendente'}"></span>`
        : key === 'sites'
          ? `<span class="ba-count">${sitesUsed}</span>`
          : '';
  return `
    <article class="card user-card adm-detail" data-id="${escapeHtml(u.id)}">
      <header class="adm-detail-head">
        <div class="adm-detail-id">
          <h3 title="${escapeHtml(u.email)}">${escapeHtml(u.email)}</h3>
          <p class="meta">${isAdmin ? 'Administrador' : 'Usuário'} · desde ${formatDate(u.createdAt)}</p>
        </div>
        <div class="adm-badges">
          <span class="status ${u.active ? 'ok' : 'error'}">${u.active ? 'conta ativa' : 'conta desativada'}</span>
          <span class="status ${ok ? 'ok' : 'error'}">${ok ? 'liberado' : 'bloqueado'}</span>
        </div>
      </header>
      <div class="adm-stats">
        <div><span>Plano</span><strong>${escapeHtml(plan)}</strong><em>${escapeHtml(until)}</em></div>
        <div><span>Sites</span><strong>${sitesUsed} / ${sitesMax}</strong><em>intervalo mín. ${Number(u.minIntervalSeconds) || 30}s</em></div>
        <div><span>E-mails hoje</span><strong>${mailUsed} / ${mailMax}</strong><em>${escapeHtml(emailNotifyLabel(emailStatus))}</em></div>
      </div>
      <div class="adm-body">
        <nav class="adm-tabs" role="tablist" aria-label="Controles do usuário" aria-orientation="vertical">
          ${ADM_TABS.map(
            ([k, label]) =>
              `<button type="button" role="tab" class="adm-tab${k === tab ? ' is-active' : ''}" data-adm-tab="${k}" aria-selected="${k === tab}">${label}${badge(k)}</button>`
          ).join('')}
        </nav>
        <div class="adm-panes">
          ${panel(
            'assinatura',
            `<h4>Assinatura</h4>
            <p class="hint">Status atual: <strong>${escapeHtml(BILLING_STATUS_LABEL[b.status] || b.status || '—')}</strong> · ${escapeHtml(plan)} · ${escapeHtml(until)}</p>
            <label class="adm-switch">
              <input type="checkbox" class="billing-active" ${u.billingActive !== false ? 'checked' : ''} />
              <span><strong>Cobrança ativa</strong><small>Desligada, o usuário perde o acesso pago e o teste.</small></span>
            </label>
            <label class="adm-switch">
              <input type="checkbox" class="billing-permanent" data-action="toggle-permanent" ${permanent ? 'checked' : ''} />
              <span><strong>Ativar permanentemente</strong><small>Sem vencimento de plano (salva na hora).</small></span>
            </label>
            <label class="adm-field">Expira em
              <input type="datetime-local" class="billing-expires" value="${toLocalInput(u.billingExpiresAt)}" ${permanent ? 'disabled' : ''} />
            </label>
            <div class="adm-quick">
              <span class="hint">Estender a partir do vencimento atual:</span>
              <button type="button" class="btn small" data-action="extend-30">+30 dias</button>
              <button type="button" class="btn small" data-action="extend-15">+15 dias</button>
              <button type="button" class="btn small" data-action="extend-1">+1 dia</button>
            </div>
            <div class="ba-savebar"><button type="button" class="btn primary" data-action="save-billing-user">Salvar assinatura</button></div>`
          )}
          ${panel(
            'limites',
            `<h4>Limites de uso</h4>
            <div class="adm-grid">
              <label class="adm-field">Limite de sites
                <input type="number" min="0" max="1000" class="max-monitors" value="${sitesMax}" />
                <small>Em uso: ${sitesUsed}</small>
              </label>
              <label class="adm-field">Intervalo mínimo (segundos)
                <input type="number" min="5" max="86400" step="5" class="min-interval-seconds" value="${Number(u.minIntervalSeconds) || 30}" />
                <small>Abaixo de 30s só com liberação do admin (mínimo 5s).</small>
              </label>
            </div>
            <div class="ba-savebar"><button type="button" class="btn primary" data-action="save-limit">Salvar limites</button></div>`
          )}
          ${panel(
            'email',
            `<h4>Notificação por e-mail</h4>
            <label class="adm-switch">
              <input type="checkbox" class="email-allowed" data-action="toggle-email-allow" ${u.emailNotifyAllowed ? 'checked' : ''} />
              <span><strong>Liberar opção de e-mail</strong><small>Desmarcado, bloqueia os alertas por e-mail mesmo em plano pago (salva na hora).</small></span>
            </label>
            <label class="adm-field">Limite de e-mails por dia
              <input type="number" min="0" max="500" class="email-daily-limit" value="${mailMax}" />
              <small>Enviados hoje: ${mailUsed}</small>
            </label>
            <p class="hint">Pedido do usuário: <strong>${escapeHtml(emailNotifyLabel(emailStatus))}</strong></p>
            <div class="ba-savebar">
              ${
                emailStatus === 'pending'
                  ? `<button type="button" class="btn small danger" data-action="reject-email">Recusar pedido</button>
                     <button type="button" class="btn small" data-action="approve-email">Aprovar e-mail</button>`
                  : ''
              }
              ${emailStatus === 'approved' ? `<button type="button" class="btn small danger" data-action="revoke-email">Revogar e-mail</button>` : ''}
              <button type="button" class="btn primary" data-action="save-email-limit">Salvar limite</button>
            </div>`
          )}
          ${panel(
            'acessos',
            `<h4>Acessos a módulos</h4>
            ${
              u.diarioPaid
                ? `<p class="hint">Diário Oficial <strong>pago</strong> até ${escapeHtml(formatDate(u.diarioPaidUntil))}${
                    adminPlanLabels[u.diarioPlanId] ? ` · ${escapeHtml(adminPlanLabels[u.diarioPlanId])}` : ''
                  }.</p>`
                : u.diarioPaidUntil
                  ? `<p class="hint">Plano do Diário venceu em ${escapeHtml(formatDate(u.diarioPaidUntil))}.</p>`
                  : ''
            }
            ${
              isAdmin
                ? ''
                : `<div class="adm-grid">
              <label class="adm-field">Buscas adicionais (créditos)
                <input type="number" min="0" max="1000" class="diario-credits" value="${Number(u.diarioCredits) || 0}" />
                <small>Cada crédito vale uma busca além das incluídas no dia.</small>
              </label>
            </div>
            <div class="ba-savebar"><button type="button" class="btn small" data-action="save-diario-credits">Salvar créditos</button></div>`
            }
            <label class="adm-switch">
              <input type="checkbox" class="diario-allowed" ${u.diarioAllowed || isAdmin ? 'checked' : ''} ${isAdmin ? 'disabled' : ''} />
              <span><strong>Diário Oficial</strong><small>${
                isAdmin
                  ? 'O administrador sempre tem acesso.'
                  : 'Liberação manual, sem pagamento e sem limite de buscas (salva na hora). Quem paga o plano do Diário é liberado automaticamente.'
              }</small></span>
            </label>`
          )}
          ${panel('sites', `<h4>Sites cadastrados</h4>${renderAdminUserMonitors(u)}`)}
          ${panel(
            'conta',
            `<h4>Conta e senha</h4>
            ${u.resetPending ? `<p class="hint warn-text">Recuperação de senha pendente desde ${formatDate(u.resetRequestedAt)}.</p>` : ''}
            ${
              u.verifyPending
                ? `<div class="adm-actions">
              <div><strong>E-mail não confirmado</strong><small>A conta só entra depois que o usuário clica no link${
                u.verifySentAt ? ` (último envio ${formatDate(u.verifySentAt)})` : ''
              }.</small></div>
              <span class="adm-actions-btns">
                <button type="button" class="btn small" data-action="resend-verify">Reenviar link</button>
                <button type="button" class="btn small" data-action="confirm-email">Confirmar manualmente</button>
              </span>
            </div>`
                : ''
            }
            <div class="adm-actions">
              <div><strong>${u.active ? 'Desativar conta' : 'Ativar conta'}</strong><small>${
                u.active ? 'Bloqueia o login e pausa o uso.' : 'Libera o login novamente.'
              }</small></div>
              <button type="button" class="btn small" data-action="toggle">${u.active ? 'Desativar' : 'Ativar'}</button>
            </div>
            <div class="adm-actions">
              <div><strong>Definir nova senha</strong><small>Você digita a nova senha do usuário.</small></div>
              <button type="button" class="btn small" data-action="password">Nova senha</button>
            </div>
            <div class="adm-actions">
              <div><strong>Link de recuperação</strong><small>Copiar o link ou enviar por e-mail ao usuário.</small></div>
              <span class="adm-actions-btns">
                <button type="button" class="btn small" data-action="reset-link">Copiar link</button>
                <button type="button" class="btn small" data-action="send-email">Enviar e-mail</button>
              </span>
            </div>
            <p class="hint reset-link-box" hidden></p>
            ${
              isAdmin
                ? ''
                : `<div class="adm-actions is-danger">
              <div><strong>Excluir usuário</strong><small>Remove a conta e todos os monitores. Não pode ser desfeito.</small></div>
              <button type="button" class="btn small danger" data-action="delete">Excluir</button>
            </div>`
            }`
          )}
        </div>
      </div>
    </article>`;
}

function renderUsers(users) {
  cachedUsers = users;
  if (!els.usersList) return;
  renderAdminKpis();
  if (!users.length) {
    els.usersList.innerHTML = `<p class="empty">Nenhum usuário cadastrado.</p>`;
    return;
  }
  const shown = filteredAdminUsers();
  if (!selectedAdminUserId || !users.some((u) => u.id === selectedAdminUserId)) {
    selectedAdminUserId = (shown[0] || users[0]).id;
  }
  const selected = users.find((u) => u.id === selectedAdminUserId);
  const list = shown.length
    ? shown
        .map((u) => {
          const { plan, until, ok } = userBillingSummary(u);
          return `
        <button type="button" class="adm-item${u.id === selectedAdminUserId ? ' is-active' : ''}" data-action="select-user" data-user-id="${escapeHtml(u.id)}">
          <span class="adm-item-top">
            <strong title="${escapeHtml(u.email)}">${escapeHtml(u.email)}</strong>
            ${userHasPending(u) ? '<span class="ba-dot is-warn" title="Pendência"></span>' : ''}
          </span>
          <span class="adm-item-meta">${u.role === 'admin' ? 'Admin · ' : ''}${escapeHtml(plan)} · ${escapeHtml(until)}</span>
          <span class="adm-item-meta">
            <span class="status ${ok ? 'ok' : 'error'}">${ok ? 'liberado' : 'bloqueado'}</span>
            ${u.active ? '' : '<span class="status error">desativada</span>'}
            ${u.verifyPending ? '<span class="status warn">e-mail não confirmado</span>' : ''}
            <span>Sites ${Number(u.monitorCount) || 0}/${Number(u.maxMonitors) || 0}</span>
          </span>
        </button>`;
        })
        .join('')
    : '<p class="empty">Nenhum usuário encontrado.</p>';
  els.usersList.innerHTML = `
    <div class="adm-list" role="listbox" aria-label="Usuários">${list}</div>
    ${selected ? renderAdminDetail(selected) : ''}`;
}

document.getElementById('adm-search')?.addEventListener('input', () => renderUsers(cachedUsers));

document.querySelector('[data-adm-filter]')?.parentElement?.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-adm-filter]');
  if (!chip) return;
  adminFilter = chip.dataset.admFilter;
  document.querySelectorAll('[data-adm-filter]').forEach((c) => c.classList.toggle('is-active', c === chip));
  renderUsers(cachedUsers);
});

async function refreshAdmin() {
  const data = await api('/admin/users');
  if (els.mailStatus) {
    if (data.mail?.configured) {
      els.mailStatus.textContent = `E-mail ativo (${data.mail.provider}).`;
      els.mailStatus.classList.remove('warn-text');
    } else {
      els.mailStatus.textContent = 'E-mail não configurado (BREVO_API_KEY / MAIL_FROM).';
      els.mailStatus.classList.add('warn-text');
    }
  }
  try {
    const billing = await api('/admin/billing');
    const plans = billing.raw?.plans || billing.config?.allPlans || [];
    adminPlanLabels = Object.fromEntries(plans.map((p) => [p.id, p.label || p.id]));
  } catch {
    /* rótulos de plano são opcionais */
  }
  renderUsers(data.users || []);
}

function applyMonitorPatch(patch) {
  if (!patch?.id) return false;
  const idx = cachedMonitors.findIndex((m) => m.id === patch.id);
  if (idx < 0) return false;
  cachedMonitors[idx] = { ...cachedMonitors[idx], ...patch };
  return true;
}

function connectSse() {
  let statusTimer = null;
  let refreshTimer = null;
  let pollTimer = null;
  let es = null;

  const scheduleRefresh = (ms = 400) => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh().catch(console.error);
    }, ms);
  };

  const bind = () => {
    if (es) {
      try {
        es.close();
      } catch {
        /* ignore */
      }
    }
    es = new EventSource('/api/events/stream', { withCredentials: true });

    es.addEventListener('ready', () => {
      els.live.textContent = 'ao vivo';
      els.live.classList.add('live');
    });

    es.addEventListener('change', (ev) => {
      let payload = {};
      try {
        payload = JSON.parse(ev.data);
      } catch {
        /* ignore */
      }
      showBrowserNotification(payload);
      if (payload.monitor?.id) {
        expandedIds.add(payload.monitor.id);
        applyMonitorPatch(payload.monitor);
        if (payload.event) {
          cachedEvents = [payload.event, ...cachedEvents.filter((e) => e.id !== payload.event.id)];
        }
        renderMonitors(cachedMonitors);
        renderDashboard();
      }
      scheduleRefresh(250);
    });

    es.addEventListener('status', (ev) => {
      let payload = {};
      try {
        payload = JSON.parse(ev.data);
      } catch {
        /* ignore */
      }
      if (payload.monitor?.id) {
        applyMonitorPatch(payload.monitor);
        renderMonitors(cachedMonitors);
        if (currentView === 'dashboard') renderDashboard();
      }
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => scheduleRefresh(100), 300);
    });

    es.addEventListener('account', (ev) => {
      let payload = {};
      try {
        payload = JSON.parse(ev.data);
      } catch {
        /* ignore */
      }
      if (payload.user) applyAccountUser(payload.user);
      if (payload.user && currentUser?.id === payload.user.id) {
        refreshSessionUi().catch(() => {});
      }
      if (currentUser?.role === 'admin' && currentView === 'admin') {
        refreshAdmin().catch(console.error);
      }
    });

    es.onerror = () => {
      els.live.textContent = 'reconectando…';
      els.live.classList.remove('live');
    };
  };

  bind();

  // Backup polling so the UI never stays stale if SSE drops.
  pollTimer = setInterval(() => {
    if (document.hidden) return;
    refresh().catch(console.error);
  }, 5000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh().catch(console.error);
  });

  return () => {
    clearTimeout(statusTimer);
    clearTimeout(refreshTimer);
    clearInterval(pollTimer);
    es?.close();
  };
}

document.querySelectorAll('.side-link, .side-offer').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

window.addEventListener('hashchange', () => {
  const view = (location.hash.replace('#', '') || 'dashboard').split('?')[0];
  setView(view);
});

els.form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    name: $('#name').value.trim(),
    url: $('#url').value.trim(),
    intervalSeconds: Math.max(userMinIntervalSeconds(), Number($('#intervalSeconds').value) || 300),
    selector: $('#selector').value.trim(),
    enabled: $('#enabled').checked,
  };
  try {
    await api('/monitors', { method: 'POST', body: JSON.stringify(body) });
    els.form.reset();
    $('#intervalSeconds').value = '300';
    $('#enabled').checked = true;
    updateSelectorHint('');
    try {
      const me = await api('/auth/me');
      if (els.quotaHint && me.quota) {
        els.quotaHint.hidden = false;
        els.quotaHint.textContent = `Sites: ${me.quota.used} de ${me.quota.maxMonitors} disponíveis.`;
      }
    } catch {
      /* ignore */
    }
    await refresh();
    setView('monitors');
  } catch (err) {
    alert(err.message);
  }
});

let pickerSelected = null;

function updateSelectorHint(selector) {
  if (!els.selectorHint) return;
  if (selector) {
    els.selectorHint.textContent = `Monitorando só: ${selector}`;
  } else {
    els.selectorHint.textContent =
      'Sem seletor, monitora a página toda (no SEI, andamentos/protocolos).';
  }
}

function resetPickerUi() {
  pickerSelected = null;
  if (els.pickerSelector) els.pickerSelector.textContent = 'Nenhuma área selecionada';
  if (els.pickerSample) els.pickerSample.textContent = '';
  if (els.pickerApply) els.pickerApply.disabled = true;
}

function loadPickerFrame(url) {
  if (!els.pickerFrame) return;
  resetPickerUi();
  if (els.pickerLoading) els.pickerLoading.hidden = false;
  const src = `/api/preview/frame?url=${encodeURIComponent(url)}&t=${Date.now()}`;
  els.pickerFrame.onload = () => {
    if (els.pickerLoading) els.pickerLoading.hidden = true;
  };
  els.pickerFrame.src = src;
}

function openRegionPicker() {
  const url = $('#url')?.value.trim();
  if (!url) {
    alert('Informe a URL do site antes de selecionar a área.');
    $('#url')?.focus();
    return;
  }
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('bad');
  } catch {
    alert('URL inválida. Use http:// ou https://');
    return;
  }
  if (!els.pickerDialog) return;
  loadPickerFrame(url);
  els.pickerDialog.showModal();
}

function closeRegionPicker() {
  els.pickerDialog?.close();
  if (els.pickerFrame) els.pickerFrame.src = 'about:blank';
  resetPickerUi();
}

els.btnPickRegion?.addEventListener('click', openRegionPicker);
els.btnClearSelector?.addEventListener('click', () => {
  const input = $('#selector');
  if (input) input.value = '';
  updateSelectorHint('');
});
els.pickerClose?.addEventListener('click', closeRegionPicker);
els.pickerReload?.addEventListener('click', () => {
  const url = $('#url')?.value.trim();
  if (url) loadPickerFrame(url);
});
els.pickerApply?.addEventListener('click', () => {
  if (!pickerSelected?.selector) return;
  const input = $('#selector');
  if (input) input.value = pickerSelected.selector;
  updateSelectorHint(pickerSelected.selector);
  closeRegionPicker();
});
els.pickerDialog?.addEventListener('close', () => {
  if (els.pickerFrame) els.pickerFrame.src = 'about:blank';
});

window.addEventListener('message', (event) => {
  if (!els.pickerDialog?.open) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'monitorweb-pick-cancel') {
    closeRegionPicker();
    return;
  }
  if (data.type !== 'monitorweb-pick') return;
  const selector = String(data.selector || '').trim();
  if (!selector) return;
  pickerSelected = {
    selector,
    text: String(data.text || '').trim(),
  };
  if (els.pickerSelector) els.pickerSelector.textContent = selector;
  if (els.pickerSample) {
    els.pickerSample.textContent = pickerSelected.text
      ? `Prévia: ${pickerSelected.text}`
      : '(região sem texto visível — o monitoramento usará o HTML dessa área)';
  }
  if (els.pickerApply) els.pickerApply.disabled = false;
});

$('#selector')?.addEventListener('input', (e) => {
  updateSelectorHint(e.target.value.trim());
});

async function handleDiffClick(eventId) {
  if (!eventId) return;
  const event = await api(`/events/${eventId}`);
  openDiff(event);
}

els.monitors?.addEventListener('click', async (e) => {
  const goPlans = e.target.closest('[data-action="go-plans"]');
  if (goPlans) {
    setView('billing');
    return;
  }

  const expandBtn = e.target.closest('[data-action="toggle-expand"]');
  if (expandBtn) {
    const id = expandBtn.closest('.card')?.dataset.id;
    if (!id) return;
    if (expandedIds.has(id)) expandedIds.delete(id);
    else expandedIds.add(id);
    renderMonitors(cachedMonitors);
    return;
  }

  const favBtn = e.target.closest('[data-action="favorite"]');
  if (favBtn) {
    const id = favBtn.closest('.card')?.dataset.id;
    if (!id) return;
    const m = cachedMonitors.find((x) => x.id === id);
    if (!m) return;
    const next = !m.favorite;
    favBtn.disabled = true;
    try {
      const updated = await api(`/monitors/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ favorite: next }),
      });
      const idx = cachedMonitors.findIndex((x) => x.id === id);
      if (idx >= 0) cachedMonitors[idx] = { ...cachedMonitors[idx], ...updated, favorite: next };
      renderMonitors(cachedMonitors);
    } catch (err) {
      alert(err.message);
    } finally {
      favBtn.disabled = false;
    }
    return;
  }

  const diffBtn = e.target.closest('button[data-action="diff"]');
  if (diffBtn) {
    try {
      await handleDiffClick(diffBtn.closest('.event')?.dataset.eventId);
    } catch (err) {
      alert(err.message);
    }
    return;
  }

  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.closest('.card')?.dataset.id;
  if (!id) return;
  const action = btn.dataset.action;

  try {
    if (action === 'edit') {
      openEditMonitor(id);
      return;
    }
    if (action === 'check') {
      btn.disabled = true;
      await api(`/monitors/${id}/check`, { method: 'POST', body: '{}' });
    }
    if (action === 'toggle') {
      const m = cachedMonitors.find((x) => x.id === id);
      await api(`/monitors/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !m.enabled }),
      });
    }
    if (action === 'delete') {
      if (!confirm('Excluir este monitor e seu histórico?')) return;
      expandedIds.delete(id);
      await api(`/monitors/${id}`, { method: 'DELETE' });
    }
    await refresh();
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
});

function openEditMonitor(id) {
  const m = cachedMonitors.find((x) => x.id === id);
  if (!m || !els.editMonitorDialog) return;
  syncIntervalInputs();
  if (els.editMonitorError) {
    els.editMonitorError.hidden = true;
    els.editMonitorError.textContent = '';
  }
  if (els.editId) els.editId.value = m.id;
  if (els.editName) els.editName.value = m.name || '';
  if (els.editUrl) els.editUrl.value = m.url || '';
  if (els.editIntervalSeconds) els.editIntervalSeconds.value = String(monitorIntervalSeconds(m));
  if (els.editSelector) els.editSelector.value = m.selector || '';
  if (!els.editMonitorDialog.open) els.editMonitorDialog.showModal();
  requestAnimationFrame(() => els.editName?.focus?.());
}

function closeEditMonitor() {
  els.editMonitorDialog?.close();
}

els.editMonitorClose?.addEventListener('click', () => closeEditMonitor());
els.editMonitorCancel?.addEventListener('click', () => closeEditMonitor());
els.editMonitorDialog?.addEventListener('click', (e) => {
  if (e.target === els.editMonitorDialog) closeEditMonitor();
});

els.editMonitorForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = els.editId?.value;
  if (!id) return;
  const body = {
    name: els.editName?.value.trim() || '',
    url: els.editUrl?.value.trim() || '',
    intervalSeconds: Math.max(userMinIntervalSeconds(), Number(els.editIntervalSeconds?.value) || 300),
    selector: els.editSelector?.value.trim() || '',
  };
  const submitBtn = els.editMonitorForm.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  if (els.editMonitorError) {
    els.editMonitorError.hidden = true;
    els.editMonitorError.textContent = '';
  }
  try {
    await api(`/monitors/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    closeEditMonitor();
    await refresh();
  } catch (err) {
    if (els.editMonitorError) {
      els.editMonitorError.textContent = err.message || 'Não foi possível salvar.';
      els.editMonitorError.hidden = false;
    } else {
      alert(err.message);
    }
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.querySelector('.list-panel')?.addEventListener('click', (e) => {
  const filterBtn = e.target.closest('[data-monitor-filter]');
  if (!filterBtn) return;
  monitorFilter = filterBtn.dataset.monitorFilter === 'favorites' ? 'favorites' : 'all';
  renderMonitors(cachedMonitors);
});

els.dashFeed?.addEventListener('click', async (e) => {
  const toggle = e.target.closest('[data-action="toggle-dash"]');
  if (toggle) {
    const id = toggle.closest('[data-dash-id]')?.dataset.dashId;
    if (!id) return;
    if (expandedDashIds.has(id)) expandedDashIds.delete(id);
    else expandedDashIds.add(id);
    renderDashboard();
    return;
  }

  const diffBtn = e.target.closest('button[data-action="diff"]');
  if (!diffBtn) return;
  try {
    await handleDiffClick(diffBtn.closest('[data-event-id]')?.dataset.eventId);
  } catch (err) {
    alert(err.message);
  }
});

els.usersList?.addEventListener('change', async (e) => {
  const box = e.target.closest('.diario-allowed');
  if (!box) return;
  const id = box.closest('.user-card')?.dataset.id;
  if (!id) return;
  const user = cachedUsers.find((u) => u.id === id);
  const next = box.checked;
  box.disabled = true;
  try {
    const data = await api(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ diarioAllowed: next }),
    });
    if (data.user) applyAccountUser(data.user);
    adminFlash(
      next
        ? `Diário Oficial liberado para ${user?.email || 'usuário'} (aparece no menu no próximo acesso).`
        : `Diário Oficial fechado para ${user?.email || 'usuário'}.`
    );
  } catch (err) {
    box.checked = !next;
    adminFlash(err.message, true);
  } finally {
    box.disabled = false;
  }
});

els.usersList?.addEventListener('click', async (e) => {
  const pick = e.target.closest('[data-action="select-user"]');
  if (pick) {
    selectedAdminUserId = pick.dataset.userId;
    renderUsers(cachedUsers);
    if (window.matchMedia('(max-width: 900px)').matches) {
      els.usersList.querySelector('.adm-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }
  const admTab = e.target.closest('[data-adm-tab]');
  if (admTab) {
    adminUserTab = admTab.dataset.admTab;
    try {
      localStorage.setItem('mw-admin-tab', adminUserTab);
    } catch {}
    const detail = admTab.closest('.adm-detail');
    detail.querySelectorAll('[data-adm-tab]').forEach((t) => {
      const on = t === admTab;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    detail.querySelectorAll('[data-adm-pane]').forEach((p) => {
      p.hidden = p.dataset.admPane !== adminUserTab;
    });
    return;
  }

  const permanentBox = e.target.closest('.billing-permanent');
  if (permanentBox && permanentBox.dataset.action === 'toggle-permanent') {
    const card = permanentBox.closest('.user-card');
    const id = card?.dataset.id;
    if (!id) return;
    const next = permanentBox.checked;
    try {
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ billingPermanent: next, billingActive: true }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(next ? 'Usuário ativado permanentemente.' : 'Ativação permanente removida.');
      await refreshAdmin();
    } catch (err) {
      permanentBox.checked = !next;
      adminFlash(err.message, true);
    }
    return;
  }

  const allowBox =
    e.target.closest('.email-allowed') ||
    e.target.closest('label.check')?.querySelector('.email-allowed');
  if (allowBox) {
    e.stopPropagation();
    const card = allowBox.closest('.user-card');
    const id = card?.dataset.id;
    if (!id) return;
    const user = cachedUsers.find((u) => u.id === id);
    // Prefer the checkbox's current value after the native toggle.
    const next = allowBox.checked;
    try {
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          emailNotifyAllowed: next,
          ...(next ? {} : { emailNotifyStatus: 'off' }),
        }),
      });
      if (data.user) {
        applyAccountUser(data.user);
        const idx = cachedUsers.findIndex((u) => u.id === id);
        if (idx >= 0) cachedUsers[idx] = { ...cachedUsers[idx], ...data.user };
      }
      adminFlash(
        next
          ? `Opção de e-mail liberada para ${user?.email || 'usuário'}. Peça ao usuário para marcar a caixa em Monitores.`
          : `Opção de e-mail bloqueada para ${user?.email || 'usuário'}.`
      );
      // Keep card open and avoid full remount flicker when possible.
      if (data.user) {
        renderUsers(cachedUsers);
      } else {
        await refreshAdmin();
      }
      await refreshSessionUi();
    } catch (err) {
      allowBox.checked = !next;
      adminFlash(err.message, true);
    }
    return;
  }

  const btn = e.target.closest('[data-action]');
  if (!btn || btn.dataset.action === 'select-user') return;
  const card = btn.closest('.user-card');
  const id = card?.dataset.id;
  if (!id) return;
  const user = cachedUsers.find((u) => u.id === id);
  const action = btn.dataset.action;
  btn.disabled = true;
  try {
    if (action === 'save-limit') {
      const maxMonitors = Number(card.querySelector('.max-monitors').value);
      const minIntervalSeconds = Number(card.querySelector('.min-interval-seconds')?.value);
      const emailNotifyDailyLimit = Number(card.querySelector('.email-daily-limit')?.value);
      const body = { maxMonitors };
      if (Number.isFinite(minIntervalSeconds)) {
        body.minIntervalSeconds = minIntervalSeconds;
      }
      if (Number.isFinite(emailNotifyDailyLimit)) {
        body.emailNotifyDailyLimit = emailNotifyDailyLimit;
      }
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Limites de ${user.email} atualizados.`);
    }
    if (action === 'save-email-limit') {
      const emailNotifyDailyLimit = Number(card.querySelector('.email-daily-limit').value);
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ emailNotifyDailyLimit }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Limite diário de e-mails de ${user.email}: ${emailNotifyDailyLimit}.`);
    }
    if (action === 'toggle-email-allow') {
      // handled by checkbox above
    }
    if (action === 'approve-email') {
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ emailNotifyAllowed: true, emailNotifyStatus: 'approved' }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Notificações por e-mail aprovadas para ${user.email}.`);
    }
    if (action === 'reject-email' || action === 'revoke-email') {
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ emailNotifyStatus: 'off' }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(
        action === 'revoke-email'
          ? `E-mail revogado para ${user.email}.`
          : `Pedido de e-mail recusado para ${user.email}.`
      );
    }
    if (action === 'toggle') {
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !user.active }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Conta ${user.email} ${user.active ? 'desativada' : 'ativada'}.`);
    }
    if (action === 'password') {
      const password = prompt(`Nova senha para ${user.email} (mín. 8 caracteres):`);
      if (!password) return;
      await api(`/admin/users/${id}/password`, { method: 'POST', body: JSON.stringify({ password }) });
      adminFlash(`Senha de ${user.email} redefinida.`);
    }
    if (action === 'resend-verify') {
      await api(`/admin/users/${id}/resend-verify`, { method: 'POST', body: '{}' });
      adminFlash(`Link de confirmação reenviado para ${user.email}.`);
      await refreshAdmin();
    }
    if (action === 'confirm-email') {
      if (!confirm(`Confirmar o e-mail de ${user.email} sem o clique no link?`)) return;
      await api(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({ emailVerified: true }) });
      adminFlash(`E-mail de ${user.email} confirmado.`);
      await refreshAdmin();
    }
    if (action === 'reset-link' || action === 'send-email') {
      const data = await api(`/admin/users/${id}/reset-link`, {
        method: 'POST',
        body: JSON.stringify({ sendEmail: action === 'send-email' }),
      });
      const box = card.querySelector('.reset-link-box');
      box.hidden = false;
      box.textContent = data.resetUrl;
      if (action === 'send-email') {
        if (data.mailed) adminFlash(`E-mail enviado para ${user.email}.`);
        else adminFlash(data.mailError || 'Falha ao enviar e-mail. Link gerado abaixo.', true);
      } else {
        try {
          await navigator.clipboard.writeText(data.resetUrl);
          adminFlash(`Link copiado para ${user.email}.`);
        } catch {
          adminFlash(`Link gerado para ${user.email}.`);
        }
      }
    }
    if (action === 'save-billing-user') {
      const billingActive = card.querySelector('.billing-active').checked;
      const billingPermanent = card.querySelector('.billing-permanent')?.checked === true;
      const local = card.querySelector('.billing-expires').value;
      const billingExpiresAt = billingPermanent ? null : local ? new Date(local).toISOString() : null;
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ billingActive, billingPermanent, billingExpiresAt }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Assinatura de ${user.email} atualizada.`);
    }
    if (action === 'save-diario-credits') {
      const diarioCredits = Number(card.querySelector('.diario-credits')?.value) || 0;
      const data = await api(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({ diarioCredits }) });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Créditos do Diário de ${user.email}: ${diarioCredits}.`);
    }
    if (action === 'extend-30' || action === 'extend-15' || action === 'extend-1') {
      const days = Number(action.split('-')[1]);
      const data = await api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ billingDaysExtend: days, billingPermanent: false }),
      });
      if (data.user) applyAccountUser(data.user);
      adminFlash(`Assinatura de ${user.email} estendida em ${days} dia(s).`);
    }
    if (action === 'delete') {
      if (!confirm(`Excluir ${user.email} e todos os monitores dele?`)) return;
      await api(`/admin/users/${id}`, { method: 'DELETE' });
      cachedUsers = cachedUsers.filter((u) => u.id !== id);
      selectedAdminUserId = null;
      adminFlash(`Usuário ${user.email} excluído.`);
    }
    await refreshAdmin();
    await refreshSessionUi();
  } catch (err) {
    adminFlash(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

els.diffClose?.addEventListener('click', () => els.diffDialog.close());
els.diffDialog?.addEventListener('click', (e) => {
  if (e.target === els.diffDialog) els.diffDialog.close();
});

els.btnNotify?.addEventListener('click', async () => {
  const currentlyOn = els.btnNotify.classList.contains('is-live');
  if (currentlyOn) {
    browserNotifyEnabled = false;
    desktopNotifyEnabled = false;
    try {
      await api('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          browserNotifications: false,
          desktopNotifications: false,
        }),
      });
    } catch {
      /* ignore */
    }
    syncEmailNotifyUi(currentUser);
    updateNotifyUi();
    return;
  }
  browserNotifyEnabled = true;
  desktopNotifyEnabled = true;
  try {
    await api('/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        browserNotifications: true,
        desktopNotifications: true,
      }),
    });
  } catch {
    /* ignore */
  }
  await enableBrowserNotifications();
  syncEmailNotifyUi(currentUser);
  updateNotifyUi();
});

function billingFlash(message, isError = false) {
  if (!els.billingFlash) return;
  els.billingFlash.hidden = false;
  els.billingFlash.textContent = message;
  els.billingFlash.classList.toggle('warn-text', isError);
}

function billingAdminFlash(message, isError = false) {
  if (!els.billingAdminFlash) return;
  els.billingAdminFlash.hidden = false;
  els.billingAdminFlash.textContent = message;
  els.billingAdminFlash.classList.toggle('warn-text', isError);
}

let cachedDiarioPlans = [];

function planById(id) {
  return cachedPlans.find((p) => p.id === id) || cachedDiarioPlans.find((p) => p.id === id) || null;
}

function renderDiarioOffer() {
  const host = document.getElementById('do-plans');
  if (!host) return;
  const status = document.getElementById('do-status');
  if (status) {
    const until = currentUser?.diarioPaidUntil;
    const active = currentUser?.diarioAccess;
    status.hidden = !active;
    status.textContent = active
      ? `Seu Diário Oficial está liberado${until ? ` até ${formatDate(until)}` : ''}. Pagar de novo soma dias ao prazo.`
      : '';
  }
  if (!cachedDiarioPlans.length) {
    host.innerHTML = `<p class="empty">Os planos do Diário estarão disponíveis em breve.</p>`;
    return;
  }
  host.innerHTML = cachedDiarioPlans
    .map((p) => {
      const days = Number(p.days) || 0;
      const perDay = days ? Number(p.price) / days : 0;
      const features = Array.isArray(p.features) ? p.features : [];
      return `
    <article class="card do-plan${p.kind === 'combo' ? ' is-combo' : ''}">
      <h4>${escapeHtml(p.label)}${p.kind === 'combo' ? '<span class="plan-kind-tag is-combo">+ Monitoramento</span>' : ''}</h4>
      <p class="do-price">${escapeHtml(brl(p.price))}<span> / ${days === 1 ? '1 dia' : `${days} dias`}</span></p>
      ${perDay ? `<p class="hint">≈ ${escapeHtml(brl(perDay))} por dia</p>` : ''}
      <ul>${features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
      <button type="button" class="btn primary" data-action="checkout" data-plan-id="${escapeHtml(p.id)}">${
        p.kind === 'combo' ? 'Assinar o combo' : 'Assinar o Diário'
      }</button>
    </article>`;
    })
    .join('');
}

const PLAN_KIND_LABEL = { monitor: 'Monitoramento', diario: 'Diário Oficial', combo: 'Monitoramento + Diário' };
const planHasDiario = (p) => p?.kind === 'diario' || p?.kind === 'combo';
const planHasMonitor = (p) => !p?.kind || p.kind === 'monitor' || p.kind === 'combo';

function renderPlans(plans) {
  const all = plans || [];
  // Planos mostra todos os tipos; a página do Diário mostra os que incluem o Diário.
  cachedPlans = all;
  cachedDiarioPlans = all.filter(planHasDiario);
  renderDiarioOffer();
  if (!els.plansGrid) return;
  if (!cachedPlans.length) {
    els.plansGrid.innerHTML = `<p class="empty">Nenhum plano disponível no momento.</p>`;
    return;
  }
  const billing = currentUser?.billing || {};
  const activePlanId =
    billing.entitled && (billing.status === 'active' || billing.source === 'paid')
      ? billing.planId || currentUser?.billingPlanId || null
      : null;
  const diarioUntil = currentUser?.diarioPaid ? currentUser?.diarioPaidUntil : null;

  const periodLabel = (days) => (days === 30 ? 'mês' : days === 1 ? 'dia' : `${days} dias`);
  const durationLabel = (days) => (days === 30 ? '30 dias' : days === 1 ? '1 dia' : `${days} dias`);
  const byDaysDesc = (a, b) => (Number(b.days) || 0) - (Number(a.days) || 0);

  const monitorPlans = cachedPlans.filter((p) => !p.kind || p.kind === 'monitor').sort(byDaysDesc);
  const diarioPlans = cachedPlans.filter((p) => p.kind === 'diario').sort(byDaysDesc);
  const comboPlans = cachedPlans.filter((p) => p.kind === 'combo').sort(byDaysDesc);

  const perDay = (p) => (Number(p.days) ? Number(p.price) / Number(p.days) : Infinity);
  // "Melhor custo": o de menor preço por dia, quando há mais de um plano no grupo.
  const bestValueId = (list) =>
    list.length > 1 ? [...list].sort((a, b) => perDay(a) - perDay(b))[0].id : null;
  const bestMonitorId = bestValueId(monitorPlans);

  // Quanto o combo economiza em relação a assinar os dois separados pelo mesmo período.
  const comboSaving = (combo) => {
    const days = Number(combo.days);
    const m = monitorPlans.find((p) => Number(p.days) === days);
    const d = diarioPlans.find((p) => Number(p.days) === days);
    if (!m || !d) return 0;
    const diff = Number(m.price) + Number(d.price) - Number(combo.price);
    return diff > 0 ? diff : 0;
  };

  const defaultFeatures = (p) => {
    const maxSites = Number(p.maxMonitors) || 100;
    return ['Alertas por e-mail', `Até ${maxSites} sites monitorados`];
  };

  const card = (p, opts = {}) => {
    const days = Number(p.days) || 0;
    const isActive = Boolean(activePlanId && planHasMonitor(p) && p.id === activePlanId);
    const features = Array.isArray(p.features) && p.features.length ? p.features : defaultFeatures(p);
    const daily = days > 1 ? `≈ ${brl(Number(p.price) / days)} por dia` : 'Ideal para testar';
    let note = '';
    if (isActive) note = `Vigente${billing.expiresAt ? ` até ${formatDate(billing.expiresAt)}` : ''}`;
    else if (p.kind === 'diario' && diarioUntil) note = `Liberado até ${formatDate(diarioUntil)} · pagar soma dias`;
    const ribbon = isActive
      ? '<span class="pc-ribbon is-active">Seu plano</span>'
      : opts.ribbon
        ? `<span class="pc-ribbon">${escapeHtml(opts.ribbon)}</span>`
        : '';
    const cta = isActive ? 'Plano atual' : opts.cta || 'Assinar';
    return `
      <article class="pc${isActive ? ' is-active' : ''}${opts.featured ? ' is-featured' : ''}" data-plan-id="${escapeHtml(p.id)}">
        ${ribbon}
        <header class="pc-head">
          <p class="pc-period">${escapeHtml(durationLabel(days))}</p>
          <h4 class="pc-name">${escapeHtml(p.label)}</h4>
        </header>
        <p class="pc-price"><span class="pc-cur">R$</span>${escapeHtml(
          Number(p.price).toLocaleString('pt-BR', { minimumFractionDigits: Number(p.price) % 1 ? 2 : 0 })
        )}<span class="pc-per">/${escapeHtml(periodLabel(days))}</span></p>
        <p class="pc-daily">${escapeHtml(daily)}</p>
        ${opts.saving ? `<p class="pc-saving">Economize ${escapeHtml(brl(opts.saving))} em relação aos dois separados</p>` : ''}
        <ul class="pc-features">${features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
        ${note ? `<p class="pc-note">${escapeHtml(note)}</p>` : ''}
        <button type="button" class="btn ${isActive ? 'ghost' : 'primary'} pc-cta" data-action="checkout" data-plan-id="${escapeHtml(p.id)}"${
          isActive ? ' disabled aria-disabled="true"' : ''
        }>${escapeHtml(cta)}</button>
      </article>`;
  };

  const group = (id, icon, title, subtitle, list, opts = {}) =>
    list.length
      ? `
    <section class="pg pg-${id}" aria-labelledby="pg-${id}">
      <header class="pg-head">
        <span class="pg-ico pg-ico-${icon}" aria-hidden="true"></span>
        <div>
          <h3 class="pg-title" id="pg-${id}">${escapeHtml(title)}</h3>
          <p class="pg-sub">${escapeHtml(subtitle)}</p>
        </div>
      </header>
      <div class="pg-cards">${list.map((p) => card(p, opts.cardOpts ? opts.cardOpts(p) : {})).join('')}</div>
    </section>`
      : '';

  els.plansGrid.innerHTML = `
    ${group('combo', 'combo', 'Plano completo', 'Monitoramento de sites e Diário Oficial juntos, pelo menor preço.', comboPlans, {
      cardOpts: (p) => ({ featured: true, ribbon: 'Mais completo', saving: comboSaving(p), cta: 'Assinar o combo' }),
    })}
    <div class="pg-pair">
      ${group('monitor', 'monitor', 'Monitoramento de sites', `Alertas por e-mail quando uma página muda. Sem plano, o teste vai até ${cachedTrialMaxMonitors} sites.`, monitorPlans, {
        cardOpts: (p) => (p.id === bestMonitorId ? { ribbon: 'Melhor custo' } : {}),
      })}
      ${group('diario', 'diario', 'Diário Oficial do RJ', 'Leitura diária do DOERJ, busca por palavras-chave e resumo por IA.', diarioPlans, {
        cardOpts: () => ({ cta: 'Assinar o Diário' }),
      })}
    </div>
    <p class="pg-foot">Pagamento por Pix ou cartão via Mercado Pago · liberação automática após a confirmação · pagar de novo soma dias ao prazo.</p>`;
}

let pixPollTimer = null;
let payMethod = 'pix';
let pendingPayPlan = null;
let cachedMpPublicKey = '';
let cardBrickController = null;
let mpSdkPromise = null;

function stopPixPoll() {
  if (pixPollTimer) {
    clearInterval(pixPollTimer);
    pixPollTimer = null;
  }
}

async function loadMercadoPagoSdk() {
  if (window.MercadoPago) return window.MercadoPago;
  if (mpSdkPromise) return mpSdkPromise;
  mpSdkPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-mp-sdk]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.MercadoPago));
      existing.addEventListener('error', () => reject(new Error('Falha ao carregar SDK Mercado Pago')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://sdk.mercadopago.com/js/v2';
    script.async = true;
    script.dataset.mpSdk = '1';
    script.onload = () => resolve(window.MercadoPago);
    script.onerror = () => reject(new Error('Falha ao carregar SDK Mercado Pago'));
    document.head.appendChild(script);
  });
  return mpSdkPromise;
}

async function unmountCardBrick() {
  try {
    await cardBrickController?.unmount?.();
  } catch {
    /* ignore */
  }
  cardBrickController = null;
  if (els.cardBrickContainer) els.cardBrickContainer.innerHTML = '';
}

function setPayMethod(method) {
  payMethod = method === 'card' ? 'card' : 'pix';
  document.querySelectorAll('.pay-method-tab').forEach((tab) => {
    const on = tab.dataset.payMethod === payMethod;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (els.payPixPane) els.payPixPane.hidden = payMethod !== 'pix';
  if (els.payCardPane) els.payCardPane.hidden = payMethod !== 'card';
  if (payMethod === 'card') {
    stopPixPoll();
    mountCardBrick().catch((err) => {
      if (els.cardPayStatus) {
        els.cardPayStatus.hidden = false;
        els.cardPayStatus.textContent = err.message || 'Não foi possível abrir o formulário de cartão.';
      }
    });
  }
}

async function mountCardBrick() {
  if (!pendingPayPlan) throw new Error('Plano não selecionado.');
  if (!cachedMpPublicKey) {
    throw new Error('Public Key do Mercado Pago não configurada. Peça ao admin em Cobranças.');
  }
  if (els.cardPayStatus) {
    els.cardPayStatus.hidden = true;
    els.cardPayStatus.textContent = '';
  }
  await unmountCardBrick();
  const MercadoPago = await loadMercadoPagoSdk();
  const mp = new MercadoPago(cachedMpPublicKey, { locale: 'pt-BR' });
  const amount = Number(pendingPayPlan.price) || 0;
  cardBrickController = await mp.bricks().create('cardPayment', 'cardPaymentBrick_container', {
    initialization: {
      amount,
      payer: {
        email: currentUser?.email || '',
      },
    },
    customization: {
      visual: {
        style: {
          theme: 'dark',
        },
      },
      paymentMethods: {
        maxInstallments: 12,
      },
    },
    callbacks: {
      onReady: () => {},
      onError: (error) => {
        if (els.cardPayStatus) {
          els.cardPayStatus.hidden = false;
          els.cardPayStatus.textContent = error?.message || 'Erro no formulário de cartão.';
        }
      },
      onSubmit: (cardFormData) =>
        new Promise(async (resolve, reject) => {
          try {
            if (els.cardPayStatus) {
              els.cardPayStatus.hidden = false;
              els.cardPayStatus.textContent = 'Processando pagamento…';
            }
            const result = await api('/billing/checkout/card', {
              method: 'POST',
              body: JSON.stringify({
                planId: pendingPayPlan.id,
                quantity: pendingPayPlan.quantity || 1,
                cardFormData,
              }),
            });
            if (result.approved || result.activated) {
              if (els.cardPayStatus) els.cardPayStatus.textContent = 'Pagamento aprovado. Plano liberado.';
              await refreshSessionUi();
              await refreshBilling();
              setTimeout(() => closePixDialog(), 1200);
              resolve();
              return;
            }
            if (els.cardPayStatus) {
              els.cardPayStatus.textContent = `Status: ${result.status || 'pendente'}${
                result.statusDetail ? ` (${result.statusDetail})` : ''
              }. Aguardando confirmação…`;
            }
            if (result.payment?.id) startPaymentPoll(result.payment.id);
            resolve();
          } catch (err) {
            if (els.cardPayStatus) {
              els.cardPayStatus.hidden = false;
              els.cardPayStatus.textContent = err.message || 'Falha no pagamento com cartão.';
            }
            reject();
          }
        }),
    },
  });
}

function closePixDialog() {
  stopPixPoll();
  void unmountCardBrick();
  pendingPayPlan = null;
  els.pixDialog?.close();
}

function startPaymentPoll(localId) {
  stopPixPoll();
  if (!localId) return;
  pixPollTimer = setInterval(async () => {
    try {
      const st = await api(`/billing/checkout/${localId}/status`);
      if (st.approved || st.activated || st.already) {
        stopPixPoll();
        if (els.pixWaiting) els.pixWaiting.textContent = 'Pagamento confirmado!';
        if (els.pixStatus) {
          els.pixStatus.hidden = false;
          els.pixStatus.textContent = 'Plano liberado.';
        }
        if (els.cardPayStatus) {
          els.cardPayStatus.hidden = false;
          els.cardPayStatus.textContent = 'Pagamento confirmado. Plano liberado.';
        }
        await refreshSessionUi();
        await refreshBilling();
        setTimeout(() => closePixDialog(), 1200);
      } else if (els.pixStatus && st.status && st.status !== 'pending') {
        els.pixStatus.hidden = false;
        els.pixStatus.textContent = `Status: ${st.status}`;
      }
    } catch {
      /* keep polling */
    }
  }, 3000);
}

function fillPayOperation(plan) {
  const amount = Number(plan?.price || 0);
  const days = Number(plan?.days) || 0;
  const maxSites = Number(plan?.maxMonitors) || 100;
  const label = plan?.label || 'Plano';
  const features =
    Array.isArray(plan?.features) && plan.features.length
      ? plan.features
      : ['Alertas por e-mail', `Até ${maxSites} sites para monitoramento`];

  if (els.pixTitle) els.pixTitle.textContent = 'Confirmar pagamento';
  if (els.payOpLabel) els.payOpLabel.textContent = label;
  if (els.pixSummary) {
    els.pixSummary.textContent = `R$ ${amount.toFixed(2).replace('.', ',')}`;
  }
  const isDiario = plan?.kind === 'diario' || plan?.kind === 'combo' || plan?.kind === 'diario-extra';
  if (els.payOpDesc) {
    els.payOpDesc.textContent = plan?.kind === 'diario-extra'
      ? 'Buscas adicionais do Diário Oficial: cada uma vale uma análise além das incluídas no dia. Os créditos entram na hora em que o pagamento é confirmado.'
      : plan?.kind === 'combo'
        ? 'Você está assinando o monitoramento de sites e o Diário Oficial no mesmo plano. Tudo é liberado automaticamente após a confirmação.'
        : isDiario
      ? 'Você está assinando o Diário Oficial no MonitorWeb: leitura diária do DOERJ, busca por palavras-chave e resumo por e-mail. O acesso é liberado automaticamente após a confirmação.'
      : 'Você está pagando a liberação deste plano no MonitorWeb: alertas por e-mail e limite ampliado de sites pelo período contratado.';
  }
  if (els.payOpDetails && isDiario) {
    const rows = [
      ['Produto', /di[aá]rio/i.test(label) ? label : `${PLAN_KIND_LABEL[plan.kind] || 'Diário Oficial'} · ${label}`],
      ['Valor', `R$ ${amount.toFixed(2).replace('.', ',')}`],
      plan.kind === 'diario-extra'
        ? ['Quantidade', `${plan.quantity || 1} busca(s)`]
        : ['Vigência', days === 1 ? '1 dia' : `${days} dias`],
      ...(plan.kind === 'combo' ? [['Limite de sites', String(maxSites)]] : []),
      ...(plan.features || []).slice(0, 4).map((f) => ['Inclui', f]),
    ];
    els.payOpDetails.innerHTML = rows
      .map(([k, v]) => `<li><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></li>`)
      .join('');
  } else if (els.payOpDetails) {
    const rows = [
      ['Produto', `Assinatura MonitorWeb · ${label}`],
      ['Valor', `R$ ${amount.toFixed(2).replace('.', ',')}`],
      ['Vigência', days === 1 ? '1 dia' : `${days} dias`],
      ['Limite de sites', String(maxSites)],
      ...features.slice(0, 4).map((f) => ['Inclui', f]),
    ];
    els.payOpDetails.innerHTML = rows
      .map(
        ([k, v]) =>
          `<li><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></li>`
      )
      .join('');
  }
}

function openPayDialog(plan) {
  if (!els.pixDialog || !plan) return;
  pendingPayPlan = plan;
  fillPayOperation(plan);
  if (els.pixCopyCode) els.pixCopyCode.value = '';
  if (els.pixStatus) {
    els.pixStatus.hidden = true;
    els.pixStatus.textContent = '';
  }
  if (els.cardPayStatus) {
    els.cardPayStatus.hidden = true;
    els.cardPayStatus.textContent = '';
  }
  if (els.pixWaiting) {
    els.pixWaiting.hidden = false;
    els.pixWaiting.textContent = 'Escolha Pix ou Cartão para continuar.';
  }
  if (els.pixQrImg) {
    els.pixQrImg.hidden = true;
    els.pixQrImg.removeAttribute('src');
  }
  if (!els.pixDialog.open) els.pixDialog.showModal();
  setPayMethod('pix');
}

function fillPixPane(payload) {
  if (els.pixCopyCode) els.pixCopyCode.value = payload.qrCode || '';
  if (els.pixWaiting) {
    els.pixWaiting.hidden = false;
    els.pixWaiting.textContent = 'Aguardando confirmação do pagamento…';
  }
  if (els.pixStatus) {
    els.pixStatus.hidden = true;
    els.pixStatus.textContent = '';
  }
  if (els.pixQrImg) {
    if (payload.qrCodeBase64) {
      els.pixQrImg.src = `data:image/png;base64,${payload.qrCodeBase64}`;
      els.pixQrImg.hidden = false;
    } else {
      els.pixQrImg.hidden = true;
      els.pixQrImg.removeAttribute('src');
    }
  }
  startPaymentPoll(payload.payment?.id);
}

async function startPixCheckout(planId, quantity = pendingPayPlan?.quantity || 1) {
  const data = await api('/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ planId, quantity }),
  });
  if (!data.qrCode && !data.qrCodeBase64) {
    throw new Error('Não foi possível gerar o QR Code Pix. Verifique o Mercado Pago.');
  }
  fillPixPane(data);
  return data;
}

async function refreshBilling() {
  const data = await api('/billing/me');
  if (data.billing && currentUser) {
    currentUser = { ...currentUser, billing: data.billing };
    syncEmailNotifyUi(currentUser);
  }
  if (data.trialMaxMonitors != null) {
    cachedTrialMaxMonitors = Number(data.trialMaxMonitors) || 5;
  }
  cachedMpPublicKey = data.mercadoPago?.publicKey || '';
  renderPlans(data.plans || []);
  if (els.billingFlash) {
    // Clear stale redirect messages when subscription is already active.
    if (data.billing?.entitled) {
      els.billingFlash.hidden = true;
      els.billingFlash.textContent = '';
      if (location.hash.includes('status=')) {
        history.replaceState(null, '', '#billing');
      }
    }
  }
}

els.plansGrid?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action="checkout"]');
  if (!btn || btn.disabled) return;
  const planId = btn.dataset.planId;
  const plan = planById(planId);
  const billing = currentUser?.billing || {};
  const activePlanId =
    billing.entitled && (billing.status === 'active' || billing.source === 'paid')
      ? billing.planId || currentUser?.billingPlanId || null
      : null;
  if (activePlanId && planId === activePlanId) {
    billingFlash('Este plano já está ativo. Novo pagamento só após o vencimento.', true);
    return;
  }
  if (!plan) {
    billingFlash('Plano não encontrado.', true);
    return;
  }
  openPayDialog(plan);
  const prevLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Abrindo…';
  try {
    await startPixCheckout(planId);
  } catch (err) {
    billingFlash(err.message, true);
    if (els.pixWaiting) els.pixWaiting.textContent = err.message;
  } finally {
    const stillActive = Boolean(activePlanId && planId === activePlanId);
    btn.disabled = stillActive;
    btn.textContent = stillActive ? 'Plano ativo' : prevLabel || 'Pagar';
  }
});

document.querySelectorAll('.pay-method-tab').forEach((tab) => {
  tab.addEventListener('click', () => setPayMethod(tab.dataset.payMethod));
});

// Compra de buscas adicionais, pedida pela aba Diário (public/diario.js).
window.addEventListener('mw:buy-diario-extra', async (e) => {
  const qty = Math.max(1, Number(e.detail?.quantity) || 1);
  const unit = Number(e.detail?.unitPrice) || 3;
  const plan = {
    id: 'diario-extra',
    kind: 'diario-extra',
    label: qty === 1 ? 'Busca adicional do Diário' : `${qty} buscas adicionais do Diário`,
    price: Math.round(unit * qty * 100) / 100,
    days: 0,
    quantity: qty,
    features: [],
  };
  openPayDialog(plan);
  try {
    await startPixCheckout(plan.id, qty);
  } catch (err) {
    if (els.pixWaiting) els.pixWaiting.textContent = err.message;
  }
});

document.getElementById('do-plans')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action="checkout"]');
  if (!btn || btn.disabled) return;
  const plan = planById(btn.dataset.planId);
  if (!plan) return;
  openPayDialog(plan);
  btn.disabled = true;
  try {
    await startPixCheckout(plan.id);
  } catch (err) {
    if (els.pixWaiting) els.pixWaiting.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

els.pixClose?.addEventListener('click', () => closePixDialog());
els.pixDialog?.addEventListener('click', (e) => {
  if (e.target === els.pixDialog) closePixDialog();
});
els.pixCopyBtn?.addEventListener('click', async () => {
  const code = els.pixCopyCode?.value || '';
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    if (els.pixStatus) {
      els.pixStatus.hidden = false;
      els.pixStatus.textContent = 'Código Pix copiado.';
    }
  } catch {
    els.pixCopyCode?.select();
    if (els.pixStatus) {
      els.pixStatus.hidden = false;
      els.pixStatus.textContent = 'Selecione e copie o código manualmente.';
    }
  }
});

function brl(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function planSummaryText(days, price) {
  const d = Number(days) || 0;
  return `${brl(price)} · ${d === 1 ? '1 dia' : `${d} dias`}`;
}

let cachedAdminPlans = [];

function setPlansDirty(dirty) {
  const el = document.getElementById('plans-dirty');
  if (el) el.hidden = !dirty;
}

function renderPlansAdmin(plans) {
  if (!els.plansAdminList) return;
  const list = plans?.length
    ? plans
    : [
        { id: 'month', label: '1 mês', days: 30, price: 30, maxMonitors: 100, active: true },
        { id: 'biweek', label: '15 dias', days: 15, price: 20, maxMonitors: 100, active: true },
        { id: 'day', label: '1 dia', days: 1, price: 10, maxMonitors: 100, active: true },
      ];
  els.plansAdminList.innerHTML = list
    .map((p, i) => {
      const on = p.active !== false;
      return `
    <div class="plan-admin-row${on ? '' : ' is-inactive'}${p.kind === 'diario' ? ' is-diario' : ''}" data-idx="${i}">
      <div class="plan-admin-top">
        <input type="text" class="plan-label" aria-label="Nome do plano" placeholder="Nome do plano" value="${escapeHtml(p.label || '')}" />
        <select class="plan-kind" aria-label="Tipo do plano" title="O que este plano libera">
          <option value="monitor"${p.kind === 'diario' ? '' : ' selected'}>Monitoramento</option>
          <option value="diario"${p.kind === 'diario' ? ' selected' : ''}>Diário Oficial</option>
          <option value="combo"${p.kind === 'combo' ? ' selected' : ''}>Monitoramento + Diário</option>
        </select>
        <span class="plan-admin-summary">${escapeHtml(planSummaryText(p.days, p.price))}</span>
        <label class="notify-switch billing-toggle plan-admin-active${on ? ' is-on' : ''}" title="Exibir este plano para os clientes">
          <span class="notify-switch-label">Ativo</span>
          <input type="checkbox" class="plan-active billing-toggle-input" hidden ${on ? 'checked' : ''} />
          <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
        </label>
        <button type="button" class="btn small ghost plan-remove" data-plan-remove title="Remover plano" aria-label="Remover plano ${escapeHtml(p.label || '')}">Remover</button>
      </div>
      <div class="plan-admin-fields">
        <label>Duração (dias)<input type="number" min="1" class="plan-days" value="${Number(p.days) || 1}" /></label>
        <label>Preço
          <span class="ba-prefix"><span aria-hidden="true">R$</span><input type="number" min="0" step="0.01" class="plan-price" value="${Number(p.price) || 0}" /></span>
        </label>
        <label class="plan-sites-field">Sites monitorados<input type="number" min="1" max="1000" class="plan-max-monitors" value="${Number(p.maxMonitors) || 100}" /></label>
      </div>
      <label class="plan-features-field">Benefícios exibidos ao cliente (um por linha)
        <textarea class="plan-features" rows="2">${escapeHtml(
          (Array.isArray(p.features) ? p.features : []).join('\n')
        )}</textarea>
      </label>
      <input type="hidden" class="plan-id" value="${escapeHtml(p.id || `plan-${i}`)}" />
    </div>`;
    })
    .join('');
}

els.plansAdminList?.addEventListener('input', (e) => {
  setPlansDirty(true);
  if (e.target.classList?.contains('plan-kind')) {
    e.target.closest('.plan-admin-row')?.classList.toggle('is-diario', e.target.value === 'diario');
  }
  const row = e.target.closest('.plan-admin-row');
  if (!row) return;
  const summary = row.querySelector('.plan-admin-summary');
  if (summary) {
    summary.textContent = planSummaryText(
      row.querySelector('.plan-days')?.value,
      row.querySelector('.plan-price')?.value
    );
  }
});

els.plansAdminList?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-plan-remove]');
  if (!btn) return;
  const rows = els.plansAdminList.querySelectorAll('.plan-admin-row');
  if (rows.length <= 1) {
    billingAdminFlash('Mantenha pelo menos um plano (desative-o se não quiser exibir).', true);
    return;
  }
  btn.closest('.plan-admin-row')?.remove();
  setPlansDirty(true);
});

function collectPlansAdminFromDom() {
  const rows = [...(els.plansAdminList?.querySelectorAll('.plan-admin-row') || [])];
  return rows.map((row, i) => ({
    id: row.querySelector('.plan-id')?.value || `plan-${Date.now()}-${i}`,
    kind: ['diario', 'combo'].includes(row.querySelector('.plan-kind')?.value)
      ? row.querySelector('.plan-kind').value
      : 'monitor',
    label: row.querySelector('.plan-label')?.value.trim() || '',
    days: Number(row.querySelector('.plan-days')?.value) || 1,
    price: Number(row.querySelector('.plan-price')?.value) || 0,
    maxMonitors: Number(row.querySelector('.plan-max-monitors')?.value) || 100,
    active: Boolean(row.querySelector('.plan-active')?.checked),
    features: String(row.querySelector('.plan-features')?.value || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  }));
}

els.btnAddPlan?.addEventListener('click', () => {
  const plans = collectPlansAdminFromDom();
  const n = plans.length + 1;
  plans.push({
    id: `plan-${Date.now()}`,
    label: `Novo plano ${n}`,
    days: 30,
    price: 30,
    maxMonitors: 100,
    active: true,
    features: ['Alertas por e-mail', 'Até 100 sites para monitoramento'],
  });
  renderPlansAdmin(plans);
  setPlansDirty(true);
  const last = els.plansAdminList?.querySelector('.plan-admin-row:last-child .plan-label');
  last?.focus();
  last?.select();
});

function renderBillingUsers(users) {
  // As assinaturas agora são geridas na aba Admin; aqui só guardamos para nomes/indicadores.
  cachedBillingUsers = users || [];
}

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderBillingPayments(payments) {
  if (!els.billingPaymentsList) return;
  const completed = (payments || []).filter((p) => {
    const status = String(p.status || '').toLowerCase();
    return status === 'approved' || status === 'accredited';
  });
  if (!completed.length) {
    els.billingPaymentsList.innerHTML = `<p class="empty">Nenhum pagamento concluído ainda.</p>`;
    return;
  }
  const planName = (id) => cachedAdminPlans.find((pl) => pl.id === id)?.label || id || 'plano';
  const emailOf = (uid) => cachedBillingUsers.find((u) => u.id === uid)?.email || '';
  els.billingPaymentsList.innerHTML = completed
    .map(
      (p) => `
    <article class="card payment-card">
      <strong title="${escapeHtml(planName(p.planId))}">${escapeHtml(planName(p.planId))} · ${escapeHtml(brl(p.amount))}</strong>
      ${emailOf(p.userId) ? `<p class="meta" title="${escapeHtml(emailOf(p.userId))}">${escapeHtml(emailOf(p.userId))}</p>` : ''}
      <p class="meta">${escapeHtml(p.method === 'card' ? 'Cartão' : 'Pix')} · R$ ${Number(p.amount).toFixed(2)} · ${escapeHtml(p.status)} · ${formatDate(p.createdAt)}</p>
      <p class="meta" title="user: ${escapeHtml(p.userId)}${
        p.mpPaymentId ? ` · MP ${escapeHtml(String(p.mpPaymentId))}` : ''
      }">user: ${escapeHtml(String(p.userId || '').slice(0, 8))}…${
        p.mpPaymentId ? ` · MP ${escapeHtml(String(p.mpPaymentId))}` : ''
      }</p>
    </article>`
    )
    .join('');
}

function syncMpEnabledToggle() {
  const wrap = document.getElementById('mp-enabled-wrap');
  if (!wrap || !els.mpEnabled) return;
  wrap.classList.toggle('is-on', Boolean(els.mpEnabled.checked));
  wrap.setAttribute('aria-checked', els.mpEnabled.checked ? 'true' : 'false');
}

els.mpEnabled?.addEventListener('change', syncMpEnabledToggle);

els.plansAdminList?.addEventListener('change', (e) => {
  const input = e.target.closest?.('.plan-active');
  if (!input) return;
  const wrap = input.closest('.plan-admin-active');
  wrap?.classList.toggle('is-on', Boolean(input.checked));
  input.closest('.plan-admin-row')?.classList.toggle('is-inactive', !input.checked);
  setPlansDirty(true);
});

async function refreshBillingAdmin() {
  const data = await api('/admin/billing');
  if (els.mpWebhookUrl) {
    els.mpWebhookUrl.textContent = `${location.origin}/api/billing/webhook`;
  }
  if (els.mpAccessToken) els.mpAccessToken.value = data.raw?.mercadoPago?.accessToken || '';
  if (els.mpPublicKey) els.mpPublicKey.value = data.raw?.mercadoPago?.publicKey || '';
  if (els.mpWebhookSecret) els.mpWebhookSecret.value = data.raw?.mercadoPago?.webhookSecret || '';
  if (els.mpEnabled) els.mpEnabled.checked = data.raw?.mercadoPago?.enabled !== false;
  syncMpEnabledToggle();
  if (els.billingTrialDays) els.billingTrialDays.value = data.raw?.trialDays ?? 30;
  if (els.billingTrialEmails) {
    els.billingTrialEmails.value = data.raw?.trialEmailDailyLimit ?? 10;
  }
  if (els.billingTrialSites) els.billingTrialSites.value = data.raw?.trialMaxMonitors ?? 5;
  const daily = document.getElementById('billing-diario-daily');
  if (daily) daily.value = data.raw?.diarioDailySearches ?? 1;
  const extra = document.getElementById('billing-diario-extra');
  if (extra) extra.value = data.raw?.diarioExtraPrice ?? 3;
  cachedAdminPlans = data.raw?.plans || data.config?.allPlans || [];
  renderPlansAdmin(cachedAdminPlans);
  setPlansDirty(false);
  renderBillingUsers(data.users || []);
  renderBillingPayments(data.payments || []);
  renderBillingKpis(data);
}

function renderBillingKpis(data) {
  const mp = data.raw?.mercadoPago || {};
  const mpOn = Boolean(mp.accessToken) && mp.enabled !== false;
  const plans = cachedAdminPlans;
  const users = data.users || [];
  const approved = (data.payments || []).filter((p) =>
    ['approved', 'accredited'].includes(String(p.status || '').toLowerCase())
  );
  const since = Date.now() - 30 * 86400000;
  const revenue = approved
    .filter((p) => new Date(p.createdAt).getTime() >= since)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const entitled = users.filter((u) => u.billing?.entitled).length;
  const kpi = (label, value, note = '', tone = '') =>
    `<div class="ba-kpi${tone ? ` is-${tone}` : ''}"><span class="ba-kpi-label">${label}</span><strong>${value}</strong>${
      note ? `<span class="ba-kpi-note">${note}</span>` : ''
    }</div>`;
  const host = document.getElementById('ba-kpis');
  if (host) {
    host.innerHTML = [
      kpi('Mercado Pago', mpOn ? 'Ativo' : 'Desligado', mpOn ? 'recebendo pagamentos' : 'pagamentos pausados', mpOn ? 'ok' : 'warn'),
      kpi('Planos ativos', `${plans.filter((p) => p.active !== false).length}`, `de ${plans.length}`),
      kpi('Assinaturas liberadas', `${entitled}`, `de ${users.length} contas`),
      kpi('Receita 30 dias', brl(revenue), `${approved.length} pagamento(s) no total`),
    ].join('');
  }
  const setText = (id, t) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t;
  };
  setText('ba-count-pay', String(approved.length));
  const dot = document.getElementById('ba-mp-dot');
  if (dot) dot.className = `ba-dot ${mpOn ? 'is-ok' : 'is-warn'}`;
  const st = document.getElementById('ba-mp-status');
  if (st) {
    st.className = `status ${mpOn ? 'ok' : 'error'}`;
    st.textContent = mpOn ? 'Conectado' : mp.accessToken ? 'Desligado' : 'Sem credenciais';
  }
}

// ---- Cobranças: abas, filtros e utilitários
const BA_TABS = ['planos', 'pagamentos', 'integracao'];

function setBillingTab(tab, { focus = false } = {}) {
  const t = BA_TABS.includes(tab) ? tab : 'planos';
  document.querySelectorAll('[data-ba-tab]').forEach((btn) => {
    const on = btn.dataset.baTab === t;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
    if (on && focus) btn.focus();
  });
  document.querySelectorAll('[data-ba-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.baPanel !== t;
  });
  try {
    localStorage.setItem('mw-billing-tab', t);
  } catch {}
}

document.querySelector('.ba-tabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ba-tab]');
  if (btn) setBillingTab(btn.dataset.baTab);
});

document.querySelector('.ba-tabs')?.addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const cur = document.querySelector('[data-ba-tab].is-active')?.dataset.baTab;
  let i = BA_TABS.indexOf(cur);
  if (e.key === 'ArrowRight') i = (i + 1) % BA_TABS.length;
  if (e.key === 'ArrowLeft') i = (i - 1 + BA_TABS.length) % BA_TABS.length;
  if (e.key === 'Home') i = 0;
  if (e.key === 'End') i = BA_TABS.length - 1;
  e.preventDefault();
  setBillingTab(BA_TABS[i], { focus: true });
});

setBillingTab((() => {
  try {
    return localStorage.getItem('mw-billing-tab') || 'planos';
  } catch {
    return 'planos';
  }
})());

document.querySelectorAll('[data-reveal]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.reveal);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Ocultar' : 'Mostrar';
  });
});

document.getElementById('mp-webhook-copy')?.addEventListener('click', async (e) => {
  const text = els.mpWebhookUrl?.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    e.target.textContent = 'Copiado';
    setTimeout(() => {
      e.target.textContent = 'Copiar';
    }, 1600);
  } catch {
    billingAdminFlash('Não foi possível copiar. Selecione o endereço manualmente.', true);
  }
});

els.btnBrowserNotify?.addEventListener('click', async () => {
  browserNotifyEnabled = !browserNotifyEnabled;
  await api('/settings', {
    method: 'PATCH',
    body: JSON.stringify({ browserNotifications: browserNotifyEnabled }),
  });
  if (browserNotifyEnabled) await enableBrowserNotifications();
  syncEmailNotifyUi(currentUser);
});

els.btnDesktopNotify?.addEventListener('click', async () => {
  desktopNotifyEnabled = !desktopNotifyEnabled;
  await api('/settings', {
    method: 'PATCH',
    body: JSON.stringify({ desktopNotifications: desktopNotifyEnabled }),
  });
  syncEmailNotifyUi(currentUser);
});

els.btnEmailNotify?.addEventListener('click', async () => {
  if (!hasPaidEmailAccess(currentUser)) {
    openEmailPlansDialog();
    return;
  }
  const enabled = currentUser?.emailNotifyStatus !== 'approved';
  try {
    const data = await api('/auth/email-notify', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    currentUser = data.user;
    syncEmailNotifyUi(currentUser);
    if (data.message) billingFlash(data.message);
  } catch (err) {
    if (
      err.message?.includes('plano') ||
      err.message?.includes('Assine') ||
      err.message?.includes('e-mail')
    ) {
      openEmailPlansDialog();
    } else alert(err.message);
    syncEmailNotifyUi(currentUser);
  }
});

function openEmailPlansDialog() {
  if (!els.emailPlansDialog) {
    setView('billing');
    return;
  }
  if (!els.emailPlansDialog.open) els.emailPlansDialog.showModal();
}

function closeEmailPlansDialog() {
  els.emailPlansDialog?.close();
}

els.emailPlansClose?.addEventListener('click', () => closeEmailPlansDialog());
els.emailPlansGo?.addEventListener('click', () => {
  closeEmailPlansDialog();
  setView('billing');
});
els.emailPlansDialog?.addEventListener('click', (e) => {
  if (e.target === els.emailPlansDialog) closeEmailPlansDialog();
});

els.mpConfigForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/admin/billing', {
      method: 'PUT',
      body: JSON.stringify({
        mercadoPago: {
          accessToken: els.mpAccessToken?.value || '',
          publicKey: els.mpPublicKey?.value || '',
          webhookSecret: els.mpWebhookSecret?.value || '',
          enabled: Boolean(els.mpEnabled?.checked),
        },
      }),
    });
    billingAdminFlash('Configuração Mercado Pago salva.');
    await refreshBillingAdmin();
  } catch (err) {
    billingAdminFlash(err.message, true);
  }
});

els.trialConfigForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/admin/billing', {
      method: 'PUT',
      body: JSON.stringify({
        trialDays: Number(els.billingTrialDays?.value) || 0,
        trialEmailDailyLimit: Number(els.billingTrialEmails?.value) || 0,
        trialMaxMonitors: Math.max(1, Number(els.billingTrialSites?.value) || 5),
      }),
    });
    billingAdminFlash('Padrão do plano trial salvo.');
    await refreshBillingAdmin();
  } catch (err) {
    billingAdminFlash(err.message, true);
  }
});

document.getElementById('diario-quota-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/admin/billing', {
      method: 'PUT',
      body: JSON.stringify({
        diarioDailySearches: Number(document.getElementById('billing-diario-daily')?.value),
        diarioExtraPrice: Number(document.getElementById('billing-diario-extra')?.value),
      }),
    });
    billingAdminFlash('Buscas do Diário salvas.');
    await refreshBillingAdmin();
  } catch (err) {
    billingAdminFlash(err.message, true);
  }
});

els.reconcileForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const mpPaymentId = String(els.mpReconcileId?.value || '').trim();
  if (!mpPaymentId) {
    billingAdminFlash('Informe o ID do pagamento.', true);
    return;
  }
  try {
    const result = await api('/admin/billing/reconcile', {
      method: 'POST',
      body: JSON.stringify({ mpPaymentId }),
    });
    if (result.activated) billingAdminFlash(`Pagamento ${mpPaymentId} liberado.`);
    else if (result.already) billingAdminFlash(`Pagamento ${mpPaymentId} já estava liberado.`);
    else if (result.unmatched) {
      billingAdminFlash('Pagamento aprovado no MP, mas sem vínculo de usuário/plano.', true);
    } else billingAdminFlash(`Status MP: ${result.status || 'ok'}`);
    if (els.mpReconcileId) els.mpReconcileId.value = '';
    await refreshBillingAdmin();
    await refreshSessionUi();
  } catch (err) {
    billingAdminFlash(err.message, true);
  }
});

els.plansAdminForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const plans = collectPlansAdminFromDom();
  try {
    await api('/admin/billing', { method: 'PUT', body: JSON.stringify({ plans }) });
    billingAdminFlash('Planos atualizados.');
    await refreshBillingAdmin();
  } catch (err) {
    billingAdminFlash(err.message, true);
  }
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  els.btnInstall?.classList.remove('hidden');
});

els.btnInstall?.addEventListener('click', async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  els.btnInstall.classList.add('hidden');
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

els.btnLogout?.addEventListener('click', async () => {
  try {
    await api('/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    /* ignore */
  }
  window.location.href = '/login.html';
});

updateNotifyUi();
bootMobileAppChrome();

(async () => {
  try {
    const me = await api('/auth/me');
    currentUser = me.user;
    if (els.userEmail && me.user?.email) {
      els.userEmail.textContent = me.user.email;
      els.userEmail.hidden = false;
      const avatar = document.getElementById('user-avatar');
      if (avatar) avatar.textContent = (me.user.email.trim()[0] || '·').toUpperCase();
    }
    document.body.classList.toggle('is-admin', me.user?.role === 'admin');
    if (els.navAdmin && me.user?.role === 'admin') {
      els.navAdmin.classList.remove('hidden');
    }
    if (els.navBilling && me.user?.role === 'admin') {
      els.navBilling.classList.remove('hidden');
    }
    syncDiarioNav(me.user);
    syncEmailNotifyUi(me.user);
    syncIntervalInputs();
    if (els.quotaHint && me.quota) {
      els.quotaHint.hidden = false;
      els.quotaHint.textContent = `Sites: ${me.quota.used} de ${me.quota.maxMonitors} disponíveis.`;
    }
    if (me.user?.accessRestricted && me.user?.role !== 'admin') {
      enforceAccessGate();
      await refreshBilling().catch(console.error);
      setView('billing');
      if (els.billingFlash) {
        els.billingFlash.hidden = false;
        els.billingFlash.textContent =
          'Conta bloqueada. Escolha um plano e pague com Pix para recuperar o acesso.';
        els.billingFlash.classList.add('warn-text');
      }
      return;
    }
    connectSse();
    await refresh();
    let hash = location.hash.replace('#', '') || 'dashboard';
    // Veio do anúncio do Diário na página inicial: abre direto a oferta (ou o Diário, se já tiver).
    if (localStorage.getItem('mw-intent') === 'diario') {
      localStorage.removeItem('mw-intent');
      if (!location.hash || hash === 'dashboard') hash = 'diario-offer';
    }
    const initial = hash.split('?')[0] || 'dashboard';
    setView(initial === 'diario-offer' && currentUser?.diarioAccess ? 'diario' : initial);
  } catch (err) {
    if (!String(err.message).includes('Não autenticado') && els.monitors) {
      els.monitors.innerHTML = `<p class="empty">Falha ao carregar: ${escapeHtml(err.message)}</p>`;
    }
  }
})();
