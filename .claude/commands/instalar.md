---
description: Instala y configura el Motor de Contenido paso a paso (Mac o Windows, marca, APIs, prueba y tareas automáticas)
---

# Instalación guiada del Motor de Contenido

Vas a dejar la herramienta funcionando en el computador de esta persona (Mac o Windows). Sigue las reglas de `CLAUDE.md`. Las más importantes: **una pregunta por mensaje**, **las claves nunca van en el chat** y **en la marca no se inventa nada**.

## Cómo llevar el avance

- `INSTALACION-ESTADO.md` es la lista de pasos. Al terminar cada paso, márcalo `- [x]` y anota debajo, en una línea, lo que quedó (sin claves ni datos sensibles).
- Si la sesión se corta, la próxima empieza leyendo ese archivo y sigue desde el primer paso sin marcar.
- Al empezar, dile en tres líneas qué van a hacer juntos, cuánto tarda (de 1 a 2 horas en total, se puede hacer por partes) y qué va a necesitar a mano: su computador, su celular, el usuario y la clave de su Instagram profesional y una tarjeta para Apify y Cloudflare (ambos tienen plan gratis o muy barato para empezar).

## Primero: ¿Mac o Windows?

Antes del paso 1, averigua el sistema (mira la plataforma en tu información de entorno: `win32` es Windows y `darwin` es Mac) y anótalo en la primera línea de `INSTALACION-ESTADO.md`. En Windows, cada comando de esta guía tiene su equivalente:

| Para | En Mac | En Windows (PowerShell) |
|---|---|---|
| Revisar el equipo | `zsh scripts/verificar.sh` | `powershell -ExecutionPolicy Bypass -File scripts/verificar.ps1` |
| Guardar una clave (la corre la persona en su propia ventana de PowerShell, abierta en la carpeta) | `zsh scripts/set-secret.sh NOMBRE` | `powershell -ExecutionPolicy Bypass -File scripts/set-secret.ps1 NOMBRE` |
| Copiar el archivo de claves | `cp .env.example .env` | `cp .env.example .env` (igual: tu herramienta de comandos en Windows es Git Bash) |
| Tareas automáticas | `zsh scripts/instalar-jobs.sh` | `powershell -ExecutionPolicy Bypass -File scripts/instalar-tareas.ps1` |
| Ver las tareas | `launchctl list \| grep motorcontenido` | `powershell -NoProfile -Command "Get-ScheduledTask MotorContenido-*"` |
| Logs | `~/Library/Logs/motor-contenido/` | `%LOCALAPPDATA%\motor-contenido\logs\` |

Cuando esta guía diga "Mac" o "Terminal", en Windows es "el computador" y "PowerShell". Ojo: en Windows tus comandos corren en Git Bash, así que los cmdlets de PowerShell van dentro de `powershell -NoProfile -Command "..."` y las rutas de los scripts con `/`.

---

## Paso 1 · Revisar el computador

**En Windows**, en vez de lo de abajo: corre `scripts/verificar.ps1` y, si falta algo, pide permiso y usa `winget` (viene con Windows 10 y 11):
- Git (Claude Code lo necesita en Windows): `winget install Git.Git`.
- Node 22.18 o más nuevo: `winget install OpenJS.NodeJS.LTS`. Después, pnpm: `npm install -g pnpm`.
- ffmpeg (videos y publicar carruseles): `winget install Gyan.FFmpeg`.
- Google Chrome (carruseles premium): `winget install Google.Chrome`.
- Claude Code tiene que ser el **ejecutable nativo** (`claude.exe`). Si `verificar.ps1` dice que está instalado con npm, que la persona corra en PowerShell `irm https://claude.ai/install.ps1 | iex`. Si `claude` quedó en otra ruta, guárdala como `CLAUDE_BIN=<ruta a claude.exe>` en `.env` (no es secreto).
- Si Chrome está en una ruta rara, `CHROME_PATH=<ruta a chrome.exe>` en `.env`.
- **Editor de video** (obligatorio, ver el bloque "Editor de video" más abajo): whisper-cli y su modelo, HyperFrames y su navegador. Chrome del sistema no lo necesita el editor (HyperFrames trae el suyo), solo los carruseles premium.
- Después de instalar con winget, hay que **cerrar y volver a abrir** PowerShell (y Claude Code) para que encuentre los programas nuevos.

**En Mac:**

1. Corre `zsh scripts/verificar.sh` y lee el resultado.
2. Si falta algo, explica en una línea para qué sirve y pide permiso antes de instalarlo:
   - Homebrew (instalador de programas para Mac): se instala desde https://brew.sh. El comando lo tiene que pegar la persona en su Terminal, porque pide la clave de la Mac.
   - Node 22 o más nuevo: `brew install node`.
   - pnpm: `corepack enable pnpm` o `brew install pnpm`.
   - ffmpeg (videos): `brew install ffmpeg`.
   - Google Chrome (para los carruseles premium): https://www.google.com/chrome/.
   - Editor de video: ver el bloque "Editor de video" de abajo (whisper, su modelo y HyperFrames). `verificar.sh` los marca como obligatorios.
3. Vuelve a correr `zsh scripts/verificar.sh` hasta que todo lo obligatorio salga en verde.

### Editor de video (Mac y Windows)

El editor (`pnpm run edit`) transcribe la voz, corta, pone subtítulos y dibuja el video. Necesita, además de ffmpeg y Node:

| Qué | Para qué | Mac | Windows |
|---|---|---|---|
| ffmpeg y ffprobe (vienen juntos) | cortar y mezclar audio y video | `brew install ffmpeg` | `winget install Gyan.FFmpeg` |
| whisper-cli | pasar tu voz a texto con tiempos por palabra | `brew install whisper-cpp` | bajar `whisper-cli.exe` de https://github.com/ggml-org/whisper.cpp/releases (el zip para Windows), dejarlo en una carpeta del PATH o poner su ruta en `WHISPER_BIN` |
| Modelo de voz `ggml-small.bin` (unos 470 MB) | lo usa whisper-cli; con `ggml-base` los subtítulos salen menos exactos | ver abajo | ver abajo |
| HyperFrames 0.9.67 | dibuja el video con los subtítulos | `npm install -g hyperframes@0.9.67` | igual, en PowerShell |
| Navegador de HyperFrames (unos 200 MB) | el "Chrome" con que dibuja; no es el Chrome del sistema | `hyperframes browser ensure` | igual |
| Fuentes | ya vienen en la carpeta (`brand/recursos/fuentes/` y `assets/fonts/`); `verificar` revisa que estén las del estilo | nada que instalar | nada que instalar |

Todo se instala **pidiendo permiso antes**, un programa a la vez. El modelo es una descarga grande: dile el tamaño y pide permiso. Con permiso:

- Mac: `mkdir -p data/models && curl -L -o data/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin`
- Windows (Git Bash, donde corres tus comandos): el mismo comando de Mac (`curl` viene con Windows 10 y 11).

Después escribe en `.env` (no es secreto): `WHISPER_MODEL=data/models/ggml-small.bin`. Sin esa línea la herramienta busca `ggml-base.bin` y el editor se detiene. Si el modelo ya está en otra carpeta del computador, pon esa ruta en `WHISPER_MODEL` en vez de bajarlo otra vez. Si `whisper-cli` o `hyperframes` no están en el PATH, usa `WHISPER_BIN` o `HYPERFRAMES_BIN` en `.env`.

`verificar` tiene que mostrar en verde: whisper-cli, el modelo, HyperFrames 0.9.67, su navegador y las fuentes. Más detalle en `docs/transcripcion.md` y la sección HyperFrames de `docs/APIS.md`. Si la persona no va a editar video todavía, anótalo en `INSTALACION-ESTADO.md` y deja esto para después, pero que sepa que `pnpm run edit` no funcionará hasta completarlo.

## Paso 2 · Instalar la herramienta

1. `pnpm install`
2. `cp .env.example .env` (solo si `.env` no existe todavía).
3. `pnpm db:migrate`
4. `pnpm test`: tiene que quedar todo en verde. Si algo falla, arréglalo antes de seguir. En Windows es la primera vez que corre esta suite: si falla un test por algo propio de Windows (rutas con `\`, permisos, procesos), arregla el código o el test sin romper el comportamiento en Mac y vuelve a correr todo.

## Paso 3 · Claude

La herramienta usa el Claude de este computador (`claude -p`), con la sesión de la persona. No hay clave de Claude en `.env`.

1. Verifica que responde: `claude -p "responde solo OK"`.
2. Explica que cada día la herramienta hace unas 10 a 40 llamadas a Claude. Con el plan Pro alcanza para empezar. Si publica mucho o se queda sin cupo, el plan Max da más margen. Que elija y lo active en https://claude.ai/upgrade si hace falta.

## Paso 4 · Entrevista de marca

Este es el paso más importante: de aquí sale la voz de todo el contenido. Hazla como una conversación, **una pregunta a la vez**, con ejemplos para que sea fácil responder. Ve escribiendo los archivos de `brand/` a medida que responde, respetando el formato de cada plantilla (las secciones `## id — Nombre` y los campos `Campo:` los lee el código). Reemplaza cada `<<COMPLETAR …>>`.

Si la persona prefiere responder por escrito o con notas de voz a su ritmo, dale `docs/cuestionario-marca.md`: tiene las mismas preguntas y, al final, un comentario que dice a qué archivo va cada respuesta. Cuando te lo devuelva, cárgalo tú.

Orden sugerido:

1. **El negocio**: qué vende, a quién, en qué país, y su usuario de Instagram. → `brand/carrusel.json` (`handle`, `name`) y `OWN_HANDLE` (este sí lo puedes escribir tú en `.env`, no es secreto).
2. **Sus clientes** (2 a 4 tipos). Por cada uno: quiénes son, escenas de dolor concretas del día a día, deseos, miedos y objeciones, y frases tal como las dicen. → `brand/audiencia.md`. Pídele que lo cuente como se lo contaría a un amigo; tú lo ordenas.
3. **Lo que vende**: cada oferta, con una palabra clave corta para que la gente comente (por ejemplo `AGENDA` o `PRECIOS`). → `brand/offers.md`.
4. **Pruebas reales**: clientes, resultados, años de experiencia, cifras. Solo lo que sea verdad y lo pueda sostener. → `brand/proof.md`. Si no tiene casos todavía, está bien: se escribe lo que haya (por ejemplo "empezando la cuenta desde cero en <mes y año>").
5. **Su voz**: tres rasgos al hablar, expresiones que usa, palabras que nunca diría, y una frase que suene exactamente a ella. Si prefiere, que te mande un audio transcrito o el texto de un video suyo. → `brand/voice.md`.
6. **Pilares de contenido** (3 a 5 temas). Propónselos tú a partir de lo anterior y que los ajuste. → `brand/pillars.md`. Cada pilar con su id en minúsculas y guiones (ejemplo `marketing-para-clinicas`).
7. **Herramientas que usa y recomienda** en su trabajo, con el uso concreto de cada una. → `brand/herramientas.md`.
8. **Estilo visual de los carruseles**: un color por pilar en formato `#RRGGBB` (nada de naranja: se confunde con el estilo de alerta), hashtags por pilar, qué oferta va con cada pilar (`offerByPillar`) y la meta de seguidores con fecha (`growthGoal`). Muestra un carrusel de prueba con `pnpm carousel --sample` y enséñale la carpeta que se generó en `out/carousels/` para que diga si le gustan los colores (el texto del ejemplo es un caso de demostración; lo que importa ahí son los colores y el estilo).
9. **Regalos (opcional)**: si tiene una guía o PDF para mandar a quien comenta la palabra clave, va en `gifts` de `brand/carrusel.json`, con título, qué recibe y el enlace público https. Si no tiene, se deja vacío.
10. **Su historia (opcional, muy recomendado)**: copia `brand/historia.example.md` a `brand/historia.md` y complétala con su historia real. Si no la quiere hacer hoy, no copies el archivo.

Al terminar, corre `pnpm brand:check` hasta que diga "Kit listo". Léele un resumen de su marca en 5 líneas y pregúntale si se siente identificada.

## Paso 5 · Cuentas de referencia

1. Pídele de 5 a 15 cuentas de Instagram de su nicho que le gusten o que le estén funcionando a otros (de cualquier país).
2. Escríbelas en `config/competitors.json` con el formato de `config/competitors.example.json`. Por defecto el radar las revisa a diario y toma su estructura (nunca sus palabras). Si alguna es solo para el estilo visual y no hay que revisarla, lleva `"use": "reference"`.

## Paso 6 · Apify (leer las cuentas de referencia)

Sigue la sección **Apify** de `docs/APIS.md`. La persona crea la cuenta y copia el token; lo guarda ella con:
`zsh scripts/set-secret.sh APIFY_TOKEN`

Prueba: `pnpm radar --per-day 1 --posts 5` (gasta muy poco). Si responde con posts, quedó.

## Paso 7 · Instagram (métricas, comentarios y publicar)

Es el paso más largo porque Meta pide varias pantallas. Sigue la sección **Instagram (Meta)** de `docs/APIS.md` **de a una pantalla por mensaje**: le dices qué botón tocar, esperas que te confirme o te mande una captura, y sigues.

Al final la persona guarda:
- `zsh scripts/set-secret.sh IG_GRAPH_TOKEN`
- `zsh scripts/set-secret.sh IG_USER_ID`

Y tú escribes `IG_LOGIN=facebook` en `.env` (no es secreto).

Prueba: `pnpm metrics --limit 5`. Si lee sus posts, quedó.

## Paso 8 · Cloudflare R2 (para publicar desde el panel)

Instagram necesita bajar el video o la imagen de una dirección temporal. La herramienta la sube a un almacenamiento privado de Cloudflare y la borra al terminar. Sigue la sección **Cloudflare R2** de `docs/APIS.md`. La persona guarda:
- `zsh scripts/set-secret.sh R2_ACCOUNT_ID`
- `zsh scripts/set-secret.sh R2_ACCESS_KEY_ID`
- `zsh scripts/set-secret.sh R2_SECRET_ACCESS_KEY`
- `zsh scripts/set-secret.sh R2_BUCKET`

Si no quiere publicar desde el panel (prefiere subir a mano desde el celular), este paso se salta y se anota en el estado.

## Paso 9 · Avisos por Telegram (opcional)

Si quiere recibir cada mañana el resumen del día en el celular, sigue la sección **Telegram** de `docs/APIS.md`. Guarda `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` con `set-secret.sh`. Si no, los avisos quedan en el log.

## Paso 10 · Panel en el celular (opcional)

Si quiere grabar con el teleprompter y publicar desde el celular, sigue la sección **Tailscale** de `docs/APIS.md`. Nunca abras el panel a internet de otra forma.

## Paso 11 · Prueba completa

1. `zsh scripts/verificar.sh`: todo lo que configuraron debe salir en verde.
2. `pnpm daily --dry-run --fixtures test/fixtures/apify/instagram`: simula el día sin gastar nada.
3. Con su permiso (gasta unas llamadas de Claude y unos centavos de Apify): `pnpm daily`.
4. Arranca el panel con `pnpm panel` y que abra `http://127.0.0.1:4747`. Recórrelo con ella: el plan del día, un guion, el teleprompter, un carrusel y la página de publicar. Detén el panel al terminar (Ctrl+C) porque en el paso 12 queda corriendo solo.

## Paso 12 · Tareas automáticas

Explica que van a quedar tres tareas en la Mac: la corrida diaria (7:00 a. m.), las métricas (cada 4 horas) y el panel siempre encendido. Pide permiso y corre:
`zsh scripts/instalar-jobs.sh`

Después verifica con `launchctl list | grep motorcontenido` (en Windows: `powershell -NoProfile -Command "Get-ScheduledTask MotorContenido-*"`). Dile que el computador tiene que estar encendido (puede estar con la pantalla apagada) a la hora de la corrida diaria. En Windows la tarea despierta el computador si está en suspensión y, si estaba apagado, corre cuando la persona vuelva a iniciar sesión; el panel arranca solo al iniciar sesión. Las tareas corren solo con la sesión de Windows iniciada (puede estar bloqueada).

Si el computador es **solo para el motor** y va a quedar encendido siempre (por ejemplo, un portátil ASUS con Ryzen), sigue `docs/WINDOWS-SIEMPRE-ENCENDIDO.md` con ella: que no se suspenda enchufado ni al cerrar la tapa, modo de máximo rendimiento, límite de carga de la batería, horas activas de Windows Update y la comprobación final. Pide permiso antes de correr los comandos de `powercfg`.

## Paso 13 · Entrega

1. Marca todo en `INSTALACION-ESTADO.md`.
2. Dale un resumen corto de cómo se usa día a día:
   - En la mañana llega el plan (en el panel y, si lo configuró, en Telegram).
   - Graba los reels con el teleprompter, revisa los carruseles y publica con un toque.
   - Los comentarios con palabra clave aparecen en "Leads" con la respuesta lista para copiar.
   - La herramienta aprende de sus métricas y ajusta el plan sola.
3. Dile que cuando quiera cambiar algo de su marca, solo te lo pida en esta carpeta.
