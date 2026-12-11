# MonitorWeb — apps Android e iOS (Capacitor)

Casca nativa para testar e, depois, publicar na Play Store e na App Store.
**A web em produção/local continua independente** — este app só abre a URL do MonitorWeb num WebView.

## Pré-requisitos

- Node 20+
- [Android Studio](https://developer.android.com/studio) (SDK + emulador ou aparelho USB com depuração)
- JDK 17 (vem com o Android Studio)

## Performance (~8 GB RAM)

Neste PC, **não rode Android Studio e o emulador ao mesmo tempo** — os dois juntos esgotam a memória e o emulador trava (“não está respondendo”).

Fluxo recomendado:

```bash
# editar código nativo
./scripts/studio-light.sh          # fecha o emulador e abre o Studio

# testar o app
./scripts/emu-lite.sh              # fecha o Studio e sobe emulador leve (1 GB)
```

Alternativa ainda melhor: celular físico via USB (quase zero RAM extra no PC).

O AVD `MonitorWeb_Lite` usa 1024 MB RAM, 2 cores e tela 720×1280.

## Setup (uma vez)

```bash
cd mobile
npm install
npm run prepare:prod    # aponta para https://monitorweb-br.fly.dev
# se ainda não existir a pasta android/:
npx cap add android
npm run sync
npm run open            # abre no Android Studio
```

No Android Studio: rode no emulador ou no celular (`Run ▶`).

## Ambiente de teste

### A) Testar contra produção (Railway)

```bash
cd mobile
npm run prepare:prod
npm run open
```

### B) Testar contra o servidor local

1. Na raiz do repo: `npm start` (porta 3000)
2. No emulador Android, `10.0.2.2` é o `localhost` da sua máquina:

```bash
cd mobile
npm run prepare:local
npm run open
```

Aparelho físico na mesma rede Wi‑Fi:

```bash
MONITORWEB_URL=http://SEU_IP_LAN:3000 npm run prepare:local
```

## Download no site (agora)

O APK fica em `public/downloads/MonitorWeb.apk` e aparece na tela de login + painel web.

```bash
cd mobile
./scripts/publish-apk.sh
# depois: commit + push na raiz do repo (deploy automático no Fly)
```

Sem `keystore.properties`, o script publica o APK **debug** (assinado, instalável com “fontes desconhecidas”).
Com keystore configurado, publica o **release**.

Link público: `https://SEU_DOMINIO/downloads/MonitorWeb.apk`

## Play Store (depois)

1. Conta em [Google Play Console](https://play.google.com/console)
2. Gerar keystore de upload (guarde backup + senhas):

```bash
keytool -genkey -v -keystore monitorweb-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias monitorweb
```

3. Copiar `android/keystore.properties.example` → `android/keystore.properties` (não commitar)
4. `./scripts/publish-apk.sh` ou Build → Generate Signed Bundle → **Android App Bundle (.aab)**
5. Enviar o AAB num track de teste interno na Play Console

Identidade do app (já definida):

| Campo | Valor |
|-------|--------|
| applicationId | `br.com.monitorweb.app` |
| appName | MonitorWeb |
| versionName / versionCode | em `android/app/build.gradle` |

## O que este app não altera

- Nada em `server/`, `public/` ou deploy Railway
- Dados continuam no volume `/data` (JSON) do backend


## Testar o layout no celular pela rede (recarga instantânea)

O servidor de desenvolvimento roda nesta máquina e é aberto pelo navegador do celular na mesma rede Wi‑Fi.
Cada alteração em `public/` aparece no celular na hora (CSS troca sem recarregar; HTML/JS recarrega a página);
alteração em `server/` reinicia o servidor e a página volta sozinha.

```bash
# na raiz do repo
LIVE_RELOAD=1 DATA_DIR=./data/dev-mobile node --watch server/index.js
```

No celular: `http://IP_DESTA_MAQUINA:3000` (veja o IP com `hostname -I`). A base `data/dev-mobile` é só de teste;
a primeira conta criada vira admin. `LIVE_RELOAD` nunca é ligado em produção.

Para abrir o mesmo servidor dentro do app (Android, celular na mesma rede):

```bash
cd mobile
MONITORWEB_URL=http://IP_DESTA_MAQUINA:3000 npm run prepare:local
```

## Layout do app

O app usa o layout de celular do site (`public/mobile.css`, só abaixo de 900px de largura — o desktop não muda):
barra superior com o título da tela, abas inferiores (Painel, Monitores, Diário, Planos), gaveta de conta no menu ☰
(Alertas, Sair e, para o admin, Admin e Cobranças), áreas seguras do notch/barra de gestos e campos de 16px
(o iOS não dá zoom). Dentro do app (`body.is-native-app`) o download do APK fica escondido.

## iOS / App Store (precisa de um Mac)

O projeto iOS só pode ser gerado e compilado no macOS com Xcode. Neste repositório já está pronto:
`appId` `br.com.monitorweb.app`, bloco `ios` no `capacitor.config.json` e o layout com áreas seguras.

No Mac:

```bash
cd mobile
npm install
npm run config:prod
npm run add:ios        # instala @capacitor/ios e cria a pasta ios/
npm run sync:ios
npm run open:ios       # abre no Xcode
```

No Xcode: escolha o Team (conta Apple Developer, US$ 99/ano), ícones e splash em `App/Assets.xcassets`,
e rode no simulador ou no iPhone. Para publicar: Product → Archive → enviar ao App Store Connect (TestFlight).

Atenção à diretriz 4.2 da Apple (apps que só abrem um site podem ser recusados): o app já usa notificações
locais nativas; antes de enviar, vale adicionar push (APNs) e garantir login, planos e monitoramento
funcionando bem dentro do app. Pagamentos de assinatura digital dentro de apps iOS podem exigir compra
pelo sistema da Apple — avaliar antes do envio.
