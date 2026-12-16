# Transcripción local de reels

## Qué hace

El clasificador de outliers etiqueta el gancho, el formato, el ángulo y el CTA. Solo con el copy casi todo
sale "other" (ej. "Comentá IA ⤵️"): el gancho real se dice en el video. Este paso transcribe el audio de los
outliers de la competencia y guarda el texto en `posts.transcript`; el clasificador ya lo lee.

Es local y gratis: usa `ffmpeg` y `whisper.cpp` en tu máquina, sin APIs ni claves. El audio no sale de tu equipo
(solo se descarga el video desde el CDN de Instagram).

## Instalación

```bash
brew install ffmpeg whisper-cpp
mkdir -p data/models
curl -L -o data/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin   # unos 470 MB
echo 'WHISPER_MODEL=data/models/ggml-small.bin' >> .env
```

En `.env`: `WHISPER_MODEL` (sin ella se busca `data/models/ggml-base.bin`, que el editor de video no recomienda; con `ggml-small.bin` sí) y, si hace falta, `WHISPER_BIN` (por defecto `whisper-cli`). Si falta algo, `pnpm daily` lo avisa una vez y sigue sin transcribir; el editor de video (`pnpm run edit`) en cambio **se detiene** y dice qué falta. `scripts/verificar.sh` (Mac) o `scripts/verificar.ps1` (Windows) lo revisa.

## Uso

- `pnpm daily` transcribe solo, entre el radar y la clasificación (no lo hace con `--dry-run` ni `--fixtures`).
- `pnpm transcribe --limit 5` lo corre por separado.

## Límites

- Solo outliers de la competencia con enlace de video, sin transcripción y de al menos 12 s.
- Máximo 5 por día, los de mayor x primero, y hasta 90 s de audio cada uno.
- Un outlier que ya estaba clasificado se reclasifica en la próxima corrida, ahora con la transcripción.
- Solo se aceptan enlaces `https` de `cdninstagram.com` y `fbcdn.net`; cualquier otro se rechaza.

## Transcripción local con tiempos por palabra

El editor de video (`pnpm run edit`, ver `docs/edicion.md`) usa el mismo `whisper-cli` y el mismo modelo, pero necesita saber **cuándo empieza cada palabra** con poco error, porque los subtítulos muestran una palabra a la vez.

Cómo lo hace: separa la toma en zonas de voz (las mismas que usa para decidir las pausas), le manda todas las zonas a un solo `whisper-cli` y, con los tiempos que da Whisper para cada pedacito de palabra (DTW), calcula dónde empieza cada palabra y la ajusta al borde de energía de la voz más cercano. Así Whisper nunca ve un silencio sobre el que pueda estirar una palabra. La invocación es:

```bash
whisper-cli -m <modelo> -l es -dtw <preset> -nfa -ojf -np <zona1.wav> <zona2.wav> ...
```

- `-dtw <preset>` activa los tiempos por pedacito de palabra. El preset sale del nombre del modelo: `ggml-small.bin` usa `small`, `ggml-large-v3-turbo-q5_0.bin` usa `large.v3.turbo`. Si el nombre no se reconoce, no hay DTW: la herramienta reparte las palabras por su largo y avisa que los tiempos son aproximados.
- `-nfa` (sin flash attention) es obligatorio con `-dtw`: con flash attention encendido, Whisper no entrega los tiempos.
- `-ojf` escribe un `.json` junto a cada archivo con los tiempos por pedacito.
- Si tu `whisper-cli` no entiende `-dtw` o `-nfa`, la herramienta lo vuelve a intentar sin DTW y lo dice con un aviso: nada se rompe, solo quedan tiempos menos exactos.

Variables opcionales:

- `WHISPER_DTW`: fuerza otro preset (por ejemplo `medium`), o `off` para apagar el modo preciso.
- `WHISPER_LANG`: idioma de la voz (por defecto `es`).

Modelo recomendado: `ggml-small.bin`, que es con el que se midió la precisión. `ggml-base` funciona, pero los subtítulos pueden salir menos exactos y la herramienta te avisa. Esto no cambia la transcripción diaria de los outliers.

### Windows

- `ffmpeg` y `ffprobe`: `winget install Gyan.FFmpeg`.
- `whisper-cli.exe`: descarga la versión para Windows de whisper.cpp, descomprímela y deja `whisper-cli.exe` en una carpeta que esté en el PATH, o indica su ruta completa en `WHISPER_BIN` (por ejemplo `C:\herramientas\whisper-cli.exe`).
- El modelo `ggml-small.bin` (https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin) va en `data/models/`; escribe `WHISPER_MODEL=data/models/ggml-small.bin` en `.env`, o indica otra ruta.
