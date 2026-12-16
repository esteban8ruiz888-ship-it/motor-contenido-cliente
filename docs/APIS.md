# Guía de servicios oficiales

Cada servicio queda **a tu nombre**: tu correo, tu tarjeta y tus permisos. Ninguna clave se pega en el chat. Todas se guardan con un comando que te pide el valor sin mostrarlo:

- **Mac** (Terminal, en la carpeta):

```bash
zsh scripts/set-secret.sh NOMBRE_DE_LA_CLAVE
```

- **Windows** (PowerShell, en la carpeta):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/set-secret.ps1 NOMBRE_DE_LA_CLAVE
```

En esta guía aparece la versión de Mac: en Windows usa la segunda con el mismo nombre de clave.

Las pantallas de estos servicios cambian seguido. Si un botón no está donde dice la guía, mándale una captura a Claude y te dice dónde quedó.

---

## Claude

- **Para qué**: escribe los guiones, los carruseles y elige las noticias del día.
- **Qué necesitas**: Claude Code instalado en este computador y tu sesión iniciada. No hay clave en `.env`. En Windows tiene que ser el instalador nativo (`irm https://claude.ai/install.ps1 | iex` en PowerShell), no el de npm.
- **Plan**: Pro alcanza para empezar. Si te quedas sin cupo con frecuencia, Max da más margen. Se cambia en https://claude.ai/upgrade.
- **Prueba**: `claude -p "responde solo OK"`.

---

## Apify (leer las cuentas de referencia)

- **Para qué**: cada mañana lee los últimos posts públicos de tus cuentas de referencia para saber qué les está funcionando.
- **Costo**: cobra por uso. El plan gratis trae un crédito mensual que alcanza para probar. Con 10 cuentas al día, el gasto suele ser de pocos dólares al mes.

1. Crea tu cuenta en https://apify.com.
2. Entra a **Settings → API & Integrations**.
3. Copia el **Personal API token**.
4. Guárdalo con `zsh scripts/set-secret.sh APIFY_TOKEN`.

---

## Instagram (Meta)

- **Para qué**: leer tus métricas, leer los comentarios con palabra clave (leads) y publicar desde el panel.
- **Qué necesitas**: una cuenta de Instagram **profesional** (creador o empresa) y una cuenta de Facebook.
- **Resultado**: un token que no se vence y el identificador de tu cuenta.

### 1. Instagram profesional
En la app de Instagram, entra a **Configuración → Tipo de cuenta y herramientas → Cambiar a cuenta profesional**. Si ya es profesional, sigue al punto 2.

### 2. Portafolio comercial
1. Entra a https://business.facebook.com y crea un **portafolio comercial** con el nombre de tu marca.
2. En **Configuración → Cuentas → Cuentas de Instagram**, agrega tu Instagram.
3. Si Meta te pide una **página de Facebook**, crea una con el nombre de tu marca y conéctala a tu Instagram.

### 3. App de desarrollador
1. Entra a https://developers.facebook.com, inicia sesión y toca **Mis apps → Crear app**.
2. Ponle un nombre (por ejemplo "Motor de contenido") y conéctala a **tu portafolio comercial**.
3. Cuando te pregunte el caso de uso, elige el de administrar contenido y mensajes de **Instagram** o el tipo **Empresa**.
4. Si te ofrece "configuración de la API con inicio de sesión de Instagram", ignórala: esta herramienta usa el inicio de sesión con Facebook.

### 4. Usuario del sistema y token
1. Vuelve a https://business.facebook.com → **Configuración → Usuarios → Usuarios del sistema → Agregar**. Ponle un nombre, con rol **Administrador**.
2. Toca **Asignar activos** y dale control total de: la app que creaste, tu cuenta de Instagram y tu página de Facebook.
3. Toca **Generar token**:
   - App: la que creaste.
   - Vencimiento: **Nunca**.
   - Permisos: `instagram_basic`, `instagram_manage_insights`, `instagram_manage_comments`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement`, `business_management`.
4. Copia el token (empieza con `EAA`) y guárdalo con `zsh scripts/set-secret.sh IG_GRAPH_TOKEN`.

### 5. Identificador de tu cuenta
Claude lo busca por ti con el token guardado y te muestra solo el identificador y el usuario:

```bash
node --env-file=.env -e "fetch('https://graph.facebook.com/v23.0/me/accounts?fields=instagram_business_account{id,username}&access_token='+process.env.IG_GRAPH_TOKEN).then(r=>r.json()).then(j=>console.log(JSON.stringify((j.data||[]).map(p=>p.instagram_business_account).filter(Boolean)), j.error?j.error.message:''))"
```

El `id` que sale junto a tu usuario es tu `IG_USER_ID`. No es secreto: Claude lo escribe en `.env` junto con `IG_LOGIN=facebook`.

- **Prueba**: `pnpm metrics --limit 5`.
- **Si las vistas, el alcance o los guardados salen vacíos**: al token le falta `instagram_manage_insights`. Genera uno nuevo con ese permiso.

---

## Cloudflare R2 (para publicar desde el panel)

- **Para qué**: Instagram descarga tu video o tus imágenes desde una dirección temporal. La herramienta los sube a un espacio **privado** tuyo y los borra al terminar.
- **Costo**: los primeros 10 GB son gratis. Con este uso normalmente no pagas nada, pero Cloudflare pide una tarjeta para activar R2.

1. Crea tu cuenta en https://dash.cloudflare.com.
2. En el menú, entra a **R2 Object Storage** y actívalo.
3. Toca **Create bucket**, ponle un nombre en minúsculas (por ejemplo `motor-contenido-tumarca`) y déjalo **privado**. No actives el acceso público.
4. En la página principal de R2 copia el **Account ID** → `zsh scripts/set-secret.sh R2_ACCOUNT_ID`.
5. Toca **Manage API tokens → Create API token**:
   - Permiso: **Object Read & Write**.
   - Limitado al bucket que creaste.
6. Copia el **Access Key ID** → `zsh scripts/set-secret.sh R2_ACCESS_KEY_ID`.
7. Copia el **Secret Access Key** → `zsh scripts/set-secret.sh R2_SECRET_ACCESS_KEY`. Cloudflare lo muestra una sola vez.
8. Guarda el nombre del bucket → `zsh scripts/set-secret.sh R2_BUCKET`.

---

## Telegram (opcional: aviso diario en el celular)

1. En Telegram, abre **@BotFather**, escribe `/newbot` y sigue los pasos.
2. Copia el token que te da → `zsh scripts/set-secret.sh TELEGRAM_BOT_TOKEN`.
3. Abre tu bot nuevo y mándale cualquier mensaje, por ejemplo "hola".
4. Claude busca tu número de chat con el token guardado:

```bash
node --env-file=.env -e "fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/getUpdates').then(r=>r.json()).then(j=>console.log([...new Set((j.result||[]).map(u=>u.message&&u.message.chat.id).filter(Boolean))]))"
```

5. Guarda ese número con `zsh scripts/set-secret.sh TELEGRAM_CHAT_ID`.

---

## Qué necesita el editor de video (resumen)

El editor (`pnpm run edit`) no usa ninguna cuenta ni clave, pero **sí** necesita cinco cosas en el computador. `scripts/verificar.sh` (Mac) y `scripts/verificar.ps1` (Windows) las marcan como obligatorias:

| Qué | Mac | Windows |
|---|---|---|
| ffmpeg y ffprobe | `brew install ffmpeg` | `winget install Gyan.FFmpeg` |
| whisper-cli | `brew install whisper-cpp` | `whisper-cli.exe` de https://github.com/ggml-org/whisper.cpp/releases, en el PATH o en `WHISPER_BIN` |
| Modelo `ggml-small.bin` (unos 470 MB) y `WHISPER_MODEL` en `.env` | ver `docs/transcripcion.md` | ver `docs/transcripcion.md` |
| HyperFrames 0.9.67 y su navegador | `npm install -g hyperframes@0.9.67` y `hyperframes browser ensure` | igual |
| Fuentes | vienen en `brand/recursos/fuentes/` y `assets/fonts/` | igual |

El navegador con el que dibuja es el de HyperFrames, no el Chrome del sistema (ese solo lo usan los carruseles premium).

---

## HyperFrames (subtítulos del editor de video)

- **Para qué**: dibujar el video con los subtítulos (`pnpm run edit`, pasada 3). Corre en tu computador, sin cuenta ni clave y sin internet.
- **Costo**: gratis (licencia Apache-2.0).
- **Versión**: esta herramienta se probó con la **0.9.67**. Con otra versión, el comando se detiene y te dice qué instalar.

1. Instálalo (Claude te pide permiso antes): `npm install -g hyperframes@0.9.67`
2. Descarga el navegador con el que dibuja (unos 200 MB, también con tu permiso): `hyperframes browser ensure`
3. Comprueba: `hyperframes --version` debe decir `0.9.67`.

Si HyperFrames no está en el PATH, indica su ruta con `HYPERFRAMES_BIN` en `.env`.

**Windows**: después de `npm install -g`, la herramienta busca solita `%APPDATA%\npm\node_modules\hyperframes\bin\hyperframes.mjs` y lo ejecuta con Node. Si lo instalaste en otro lado, pon esa ruta en `HYPERFRAMES_BIN`.

---

## Tailscale (opcional: el panel en tu celular)

- **Para qué**: abrir el panel desde el celular (grabar con el teleprompter, publicar) sin exponerlo a internet. Tailscale crea una red privada entre **tus** dispositivos.
- **Costo**: gratis para uso personal.

1. Instala Tailscale en el computador (https://tailscale.com/download; en Windows también `winget install Tailscale.Tailscale`) y en el celular (App Store o Play Store).
2. Inicia sesión con **la misma cuenta** en los dos.
3. En el computador, Claude corre `tailscale serve --bg --https=443 http://127.0.0.1:4747` para darle al panel una dirección https privada.
4. El panel muestra al arrancar la dirección para el celular (termina en `.ts.net`). Guárdala en la pantalla de inicio del celular.

Nunca uses otro método (túneles públicos, abrir puertos del router) para ver el panel desde afuera.

---

## GitHub (opcional: más noticias de herramientas nuevas)

Sin token, la búsqueda diaria de repositorios de IA funciona igual, con menos cupo. Si quieres más:

1. En https://github.com/settings/tokens crea un token **fine-grained** sin ningún permiso extra (solo lectura pública).
2. Guárdalo con `zsh scripts/set-secret.sh GITHUB_TOKEN`.
