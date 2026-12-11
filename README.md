# MonitorWeb

Ferramenta web para monitorar mudanças em páginas e avisar por notificação no navegador (PWA) ou no sistema (quando rodar localmente).

## O que faz

- Cadastra URLs com intervalo de checagem
- Compara o conteúdo (texto limpo ou seletor CSS)
- Guarda histórico de alterações com diff
- Envia eventos em tempo real (SSE)
- Notificações no navegador / app instalada
- `notify-send` no Linux quando o servidor roda no mesmo PC

## Rodar local

```bash
export PATH="$HOME/micromamba/envs/dev/bin:$PATH"   # se Node estiver no micromamba
npm install
npm start
```

Abra http://localhost:3000

## App Android (teste / Play Store)

Casca Capacitor em [`mobile/`](mobile/) — **não altera** a web. Abre a URL do MonitorWeb no WebView.

Em máquina com **~8 GB de RAM**, use o modo leve (não sobe o emulador junto):

```bash
mobile/scripts/studio-light.sh
```

Ou o fluxo completo:

```bash
cd mobile
npm install
npm run prepare:prod   # Railway
# ou: npm run prepare:local   # emulador → http://10.0.2.2:3000
npx cap add android    # só na primeira vez
npm run open           # Android Studio
```

**Dica de performance:** no PC com pouca RAM, teste no **celular USB** em vez do emulador; Studio + emulador + Chrome/Cursor costuma estourar memória.

Detalhes, keystore e publicação: [`mobile/README.md`](mobile/README.md).

## Fly.io (produção)

O app roda no Fly.io, região **São Paulo (`gru`)**, app `monitorweb-br` → https://monitorweb.online (domínio na Locaweb; o antigo https://monitorweb-br.fly.dev redireciona para ele)

- Configuração em [`fly.toml`](fly.toml): uma máquina sempre ligada (o agendador e o SSE precisam disso), 1 GB de RAM, health check em `/api/health`
- Volume `monitorweb_data` montado em `/data` (banco JSON, diário, pagamentos), com snapshots diários
- Build pelo `Dockerfile` (Node + Python do Diário Oficial)

```bash
fly deploy                       # publicar
fly logs -a monitorweb-br        # logs
fly ssh console -a monitorweb-br # shell na máquina
fly secrets list -a monitorweb-br
```

Segredos (`fly secrets set NOME=valor -a monitorweb-br`): `APP_BASE_URL`, `SESSION_SECRET`, `BREVO_API_KEY`, `MAIL_FROM`, `GROQ_API_KEY`, `FETCH_RELAY_URL`, `FETCH_RELAY_SECRET`, `PROXY_URL`.

Variáveis opcionais:

| Variável   | Padrão   | Uso                          |
|------------|----------|------------------------------|
| `PORT`     | `3000`   | Porta HTTP                   |
| `DATA_DIR` | `./data` | Pasta do banco JSON          |
| `PROXY_URL` | —       | Proxy HTTP(S) de saída |
| `FETCH_TIMEOUT_MS` | `20000` | Timeout de busca por página |

O antigo deploy no Railway (`railway.toml`) fica até a migração ser concluída.

### SEI / sites do governo

Alguns sites (como `sei.rj.gov.br`) **não respondem a servidores no exterior**. Fora do Brasil a checagem pode dar timeout; rodando no Fly em `gru` o acesso costuma ser direto.

**Solução incluída:** relay em São Paulo (`relay/`, Fly.io região `gru`).

Se ainda precisar do relay:

| Variável | Exemplo |
|----------|---------|
| `FETCH_RELAY_URL` | `https://monitorweb-relay.fly.dev` |
| `FETCH_RELAY_SECRET` | mesmo valor de `RELAY_SECRET` do relay |
| `PROXY_URL` | opcional; proxy HTTP(S) clássico, se preferir |

Veja `relay/README.md` para o deploy.

## Notificações

- **Navegador / PWA:** clique em “Ativar notificações” e, se quiser, “Instalar no PC”
- **Desktop local:** deixe “Notificações do sistema” ligado; requer `notify-send` (libnotify)

No servidor (Fly), as notificações de desktop do servidor não chegam ao seu PC — use as do navegador/PWA com o painel aberto (ou instalado).
