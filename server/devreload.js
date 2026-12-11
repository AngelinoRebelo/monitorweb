// Recarga automática para testar no celular durante o desenvolvimento.
// Só liga com LIVE_RELOAD=1 (nunca em produção): o navegador recebe um aviso por SSE
// quando algo em public/ muda — CSS troca na hora, o resto recarrega a página.
// Quando o servidor reinicia (node --watch, mudança em server/), a página recarrega sozinha.
import fs from 'node:fs';
import path from 'node:path';

export const LIVE_RELOAD = process.env.LIVE_RELOAD === '1' && process.env.NODE_ENV !== 'production';

const CLIENT = `(() => {
  if (navigator.serviceWorker) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
  }
  let opened = false;
  function connect() {
    const es = new EventSource('/__livereload');
    es.onopen = () => {
      if (opened) location.reload(); // servidor voltou após reiniciar
      opened = true;
    };
    es.addEventListener('css', () => {
      // Carrega o CSS novo ao lado do antigo e só remove o antigo quando o novo chegou
      // (trocar o href direto deixa a página sem estilo se chegarem dois avisos seguidos).
      document.querySelectorAll('link[rel="stylesheet"]:not([data-lr-old])').forEach((l) => {
        const u = new URL(l.href, location.href);
        if (u.origin !== location.origin) return;
        u.searchParams.set('lr', Date.now());
        const n = l.cloneNode();
        n.href = u.toString();
        l.setAttribute('data-lr-old', '');
        n.onload = n.onerror = () => l.remove();
        l.after(n);
      });
    });
    es.addEventListener('reload', () => location.reload());
    es.onerror = () => {
      es.close();
      setTimeout(connect, 800);
    };
  }
  connect();
})();`;

export function setupLiveReload(app, publicDir) {
  if (!LIVE_RELOAD) return;
  const clients = new Set();

  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/__livereload.js', (_req, res) => {
    res.type('application/javascript').send(CLIENT);
  });

  app.get('/__livereload', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(': ok\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  });

  let timer = null;
  let kind = 'css';
  fs.watch(publicDir, { recursive: true }, (_ev, file) => {
    if (!file || file.startsWith('downloads')) return;
    if (!String(file).endsWith('.css')) kind = 'reload';
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const c of clients) c.write(`event: ${kind}\ndata: ${Date.now()}\n\n`);
      console.log(`[livereload] ${kind} (${file})`);
      kind = 'css';
    }, 300);
  });
  console.log('[livereload] ativo: alterações em public/ recarregam o navegador');
}

/** Envia um HTML com o script de recarga (só em LIVE_RELOAD). */
export function sendHtml(res, file) {
  if (!LIVE_RELOAD) return res.sendFile(file);
  const html = fs.readFileSync(file, 'utf8').replace(
    '</body>',
    '<script src="/__livereload.js"></script></body>'
  );
  res.type('html').send(html);
}

/** Middleware: serve páginas .html com o script de recarga (só em LIVE_RELOAD). */
export function liveHtml(publicDir) {
  return (req, res, next) => {
    if (!LIVE_RELOAD || req.method !== 'GET') return next();
    const p = req.path === '/' ? '/index.html' : req.path;
    if (!p.endsWith('.html')) return next();
    const file = path.join(publicDir, path.normalize(p));
    if (!file.startsWith(publicDir) || !fs.existsSync(file)) return next();
    return sendHtml(res, file);
  };
}
