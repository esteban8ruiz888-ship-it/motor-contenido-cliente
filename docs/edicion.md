# Exportar un guion para edición

La edición de video la hace una herramienta externa. Este comando solo prepara un archivo de traspaso neutral; no edita video ni llama a nada externo.

```
pnpm export-edit <scriptId> [--takes <carpeta>]
```

- `<scriptId>`: id del guion (no puede estar rechazado). No cambia su estado.
- `--takes <carpeta>`: carpeta con las tomas grabadas. Se listan los `.mp4`, `.mov` y `.m4v` que estén directamente en ella (sin subcarpetas). Si la carpeta no existe, la lista queda vacía.

## Dónde se escribe

En `out/edit/<scriptId>/`:

- `manifest.json`: el manifiesto, con formato legible.
- `guion.md`: el guion completo en Markdown.

## Qué contiene el manifiesto

- `version`: versión del formato (hoy `1`).
- `scriptId`, `title`: identificador y título del guion.
- `createdAt`: fecha de la exportación (ISO 8601).
- `language`: idioma, siempre `es`.
- `target`: destino. Instagram, relación de aspecto `9:16`, máximo 90 segundos.
- `hook`: el gancho de apertura.
- `segments`: seis tramos en orden (`hook`, `callOut`, `credibility`, `compass`, `coreLearning`, `cta`), cada uno con `text`, `estimatedStartS` (inicio acumulado) y `estimatedDurationS`.
- `onScreenText`: textos que van en pantalla.
- `cta`: tipo (`type`) y texto (`text`) de la llamada a la acción.
- `takes`: tomas encontradas, con `path` y `sizeBytes`.
- `notes`: avisos. Los tiempos son estimados por cantidad de palabras, no medidos sobre lo grabado.

## Pasada 1: cortes

Con una toma tuya hablando a cámara, el motor quita las pausas, te propone quitar las tomas repetidas y las muletillas, y te deja un video cortado para revisar. Nunca publica nada.

```bash
pnpm run edit <scriptId> [--toma <archivo>]
```

(Se escribe `pnpm run edit` y no `pnpm edit`, porque `edit` ya es un comando propio de pnpm.)

- Sin `--toma`, usa la toma del `manifest.json` del guion, pero solo si hay exactamente una. Si hay varias, indica cuál con `--toma <archivo>`.
- Formatos de entrada: `.mp4`, `.mov` y `.m4v`. El resultado siempre es un `.mp4`.
- Necesita `ffmpeg`, `whisper-cli` con su modelo, HyperFrames y las fuentes (la lista y el comando de cada sistema está en `docs/APIS.md`, y `scripts/verificar.sh` o `.ps1` lo revisa); si falta algo, el comando te dice qué y cómo instalarlo (ver `docs/transcripcion.md`).

### Qué archivos deja

En `out/edit/<scriptId>/`:

- `cortado.mp4`: la toma sin pausas ni repeticiones.
- `plan-cortes.json`: lo que se quitó. Es lo que apruebas.
- `words.original.json`: las palabras con sus tiempos en la toma original.
- `words.json`: las mismas palabras con los tiempos del video cortado. Es el reloj que usarán los pasos siguientes.
- `estado.json`: en qué paso va el trabajo (`pendiente`, `generada`, `validada`, `aprobada`).

### Cómo leer `plan-cortes.json`

- `pausas`: silencios largos (más de 0,4 s) que se quitan, con `inicio` y `fin` en segundos. Se deja un respiro de 0,1 s.
- `quitar`: tramos de palabras que se quitan, por número de palabra (`desde` y `hasta`, ambos incluidos, tal como salen en `words.original.json`), con el `tipo` (`toma-repetida`, `muletilla` o `error`) y el `motivo`.

Puedes editar el archivo a mano (borrar una pausa o un tramo que no quieras quitar). Al correr el comando de nuevo se vuelve a armar `cortado.mp4` con tu plan.

### Aprobar y rehacer

- Si el video te gusta: `pnpm run edit <scriptId> --aprobar`. Si cambiaste el plan después de revisarlo, vuelve a correr el comando antes de aprobar.
- Para empezar de cero: `pnpm run edit <scriptId> --pasada 1`.
- Si ya aprobaste los cortes, `pnpm run edit <scriptId>` sigue con los subtítulos (pasada 3), cuando los apruebes con los gráficos (pasada 4) y después con el sonido (pasada 5).

### Variables opcionales (`.env`)

- `FFMPEG_BIN` y `FFPROBE_BIN`: ruta de `ffmpeg` y `ffprobe` si no están en el PATH.
- `HYPERFRAMES_BIN`: ruta de HyperFrames si no está en el PATH.
- `WHISPER_DTW`: preset de tiempos precisos de Whisper, o `off` (ver `docs/transcripcion.md`).
- `WHISPER_LANG`: idioma de la voz (por defecto `es`).
- `WHISPER_BIN` y `WHISPER_MODEL`: ver `docs/transcripcion.md`.

## Pasada 2: el recorte

Sirve para una sola cosa: poner una palabra grande **detrás** de tu cabeza, con tu cuerpo pasando por delante (el texto detrás).
Es opcional y viene apagada: solo corre si el estilo lo pide (`recorte.activo: true` en `brand/estilo-video.json`, o una ficha
que dice que una palabra va detrás de la persona). Si el estilo no lo pide, se salta sola y todo sigue igual que antes.

Cómo se usa:

1. Prepara el programa de recorte una sola vez: `pnpm run recorte:preparar`. Te dice qué necesita, cuánto pesa y su licencia,
   y te pregunta antes de bajar nada.
   - En Mac no se descarga nada: usa Vision, que viene con macOS, y compila un programa pequeño de esta carpeta con `swiftc`.
     Para eso hacen falta las herramientas para desarrolladores de Apple. Si tu Mac no las tiene, te lo dice y sigue sin
     texto detrás; si las quieres, las instalas tú con `xcode-select --install` (cerca de 1 GB; tu Mac te pide permiso).
   - **En Windows todavía no está disponible.** El camino previsto es el modelo MODNet (licencia Apache-2.0, unos 25 MB) con
     Python 3.12 o más nuevo y los programas onnxruntime (MIT), numpy y pillow (unos 60–70 MB) en una carpeta privada; el
     último recurso, MediaPipe (Apache-2.0), más tosco en el pelo. Falta confirmar de dónde se baja cada modelo y su huella:
     hasta entonces la pasada 2 te dice que en Windows no está disponible y el video sigue sin texto detrás.
2. Corre `pnpm run edit <id> --pasada 2` (o simplemente `pnpm run edit <id>` después de aprobar los cortes).
3. Deja en la carpeta del guion:
   - `mate.mp4`: tu silueta en blanco y negro, cuadro por cuadro (blanco = tú).
   - `mate.json`: de qué video y con qué estilo salió, y dónde está tu cabeza en cada segundo.
   - `vista-recorte.mp4`: tú sobre un fondo magenta, para revisar los bordes.
4. Mira `vista-recorte.mp4`. Si los bordes y el pelo se ven bien: `pnpm run edit <id> --pasada 2 --aprobar`.

Si el programa de recorte no está listo, la pasada queda `omitida` con un mensaje simple: el comando para prepararlo cuando
`recorte:preparar` lo puede arreglar, o qué falta cuando no (por ejemplo, en Windows). En los dos casos el video sigue sin texto
detrás. Si no hay ninguna persona en el video, te lo dice.

Rehacerla: si ya aprobaste subtítulos, gráficos o sonido, rehacer el recorte los vuelve a abrir. Por eso te pide confirmarlo con
`pnpm run edit <id> --pasada 2 --rehacer`.

Límites: el pelo muy suelto queda más suave, los lentes y una mano delante de la cara pueden confundirlo, y está pensado para
una sola persona en cuadro. En la pasada 4, Claude puede proponer una palabra detrás (máximo una), solo si se dice en ese momento,
dura hasta 3 s y tiene que verse al menos el 35 % a los lados de tu cabeza; el crítico revisa que la cabeza quede libre.

## Pasada 3: subtítulos

Con los cortes aprobados, el motor pone los subtítulos **palabra por palabra** sobre `cortado.mp4`. Nunca publica nada.

```bash
pnpm run edit <scriptId>
```

(Sin opciones, el comando hace la siguiente pasada que falta. También puedes escribir `pnpm run edit <scriptId> --pasada 3`.)

Necesita HyperFrames, el programa que dibuja el video (ver `docs/APIS.md`). Si falta, el comando te dice qué instalar y no cambia nada.

### Qué archivos deja

En `out/edit/<scriptId>/`:

- `subtitulos.json`: lo que se va a mostrar. Es lo que revisas y puedes corregir.
- `subtitulado.mp4`: el video con los subtítulos.
- `render-subtitulos/`: la composición con la que se dibujó el video (la letra va dentro, no usa internet).
- `estado.json`: la pasada 3 pasa por `generada`, `validada` y `aprobada`.
- Si el estilo no usa texto detrás de la cabeza, la pasada 2 (el recorte) queda marcada `omitida` con su aviso y los subtítulos siguen solos.

### Cómo leer `subtitulos.json`

- `eventos`: un subtítulo cada uno, con `texto`, `inicio` y `fin` en segundos, `palabras` (qué palabras de `words.json` cubre), `fontPx` (el tamaño de letra) y, si hace falta, `clave: true` (el subtítulo va en el color de palabra clave del estilo).
- Por defecto es **una palabra por subtítulo** (con `"modo": "frase"` son frases cortas): aparece cuando la dices y se queda hasta que empieza la siguiente (como máximo 0,6 s). La única excepción es una palabra corta y rápida (como «de», «la», «y», «un»), que se junta con la de al lado, o con la anterior si termina una frase, para que alcances a leerla. Las palabras largas nunca se juntan.
- `omitidas`: palabras que eran solo signos (por ejemplo «—»). No se muestran, pero quedan anotadas.
- Un signo de puntuación al final de la palabra no se muestra. Las cifras se muestran tal como las dijiste.
- Si corriges un texto a mano (una letra mal escrita), vuelve a correr `pnpm run edit <scriptId>`: se respeta tu cambio y se dibuja de nuevo. Un cambio que muestre una **cifra que no dijiste**, que deje una palabra sin subtítulo o que haga que dos subtítulos se pisen se rechaza con un mensaje que dice qué arreglar.
- Si cambias el estilo o los cortes y no tocaste `subtitulos.json`, se rehace solo y te avisa.

### El estilo: `brand/estilo-video.json`

Todo lo que se ve (tamaño, color, sombra, caja, zona de la pantalla, tiempos de cada subtítulo) sale de este archivo; nada está escrito en el código. Los números son píxeles del lienzo (1080×1920 a 30 cuadros por segundo). Puedes escribirlo a mano o sacarlo de una ficha de estilo (ver «Importar el estilo desde una ficha»).

- `subtitulos.modo`: `"palabra"` (una palabra por subtítulo) o `"frase"` (frases cortas). En `"frase"`, `subtitulos.frase.maxPalabras` (de 1 a 6, por defecto 3) es lo más que se junta, y `frase.maxS` (por defecto 2,5) lo más que dura. Una frase también termina al acabar la oración y en una pausa.
- `subtitulos.tipografia`: `familia`, `archivo` de la letra, `peso`, `tamanoPx` (con `minPx` como piso para palabras muy largas) y `letras` (`minusculas`, `mayusculas` u `original`).
- `subtitulos.color`, `subtitulos.sombra` (o `null` para quitarla) y `subtitulos.contorno` (`{ "color": "#000000", "anchoPx": 6 }`, o `null`).
- `subtitulos.caja`: una caja detrás del texto, `{ "color": "#000000", "opacidad": 0.6, "padXPx": 24, "padYPx": 12, "radioPx": 16 }`, o `null` (sin caja).
- `subtitulos.acento`: el color de las palabras clave, `{ "color": "#FFD400", "cifras": true }`, o `null` (sin color aparte). Con `cifras: true`, un subtítulo que tiene una cifra sale con ese color solo. Para marcar otro a mano, pon `"clave": true` en ese subtítulo de `subtitulos.json` (o quítalo con `false`). En una frase se pinta la frase entera.
- `subtitulos.zona`: franja vertical donde se muestra el texto (`arribaPx` y `abajoPx`). Tiene que quedar dentro de `zonasSeguras`, que protege la parte que tapa la interfaz de Instagram.
- `subtitulos.palabra`: `maxS` (lo más que dura un subtítulo de una palabra), `adelantoS` (los muestra un poco antes de oírse, porque adelantado se siente sincronizado y atrasado no) y `sostenS` (cuánto se queda después de que termina la voz). Cada palabra va sola. Solo una palabra corta (`palabraCortaLetras` letras o menos) y más rápida que `legibleS` se junta con otra, y nunca hay más de `maxPorTrozo` palabras en un subtítulo.
- `subtitulos.entrada`: cómo aparece cada subtítulo, con `tipo` y `duracionS` (de 0,02 a 0,5 s):
  - `"ninguna"`: aparece y desaparece en su momento, sin animación.
  - `"aparecer"`: un fundido.
  - `"subir"`: sube 8 px mientras aparece.
  - `"pop"`: crece de 80 % a 100 % mientras aparece.

  Son animaciones de CSS que HyperFrames dibuja cuadro por cuadro (se comprobó con un render real: cada cuadro cae donde debe). No usan GSAP ni nada que haya que instalar.

Si el archivo no existe, se usa un estilo por defecto y se avisa. Si tiene un error, el mensaje dice en qué campo. Un archivo hecho antes de que existieran la caja, el contorno o las frases sigue valiendo y se dibuja igual que antes.

### Dónde van las letras

Pon el archivo de la letra (`.ttf`) en `brand/recursos/fuentes/` y escribe su nombre en `subtitulos.tipografia.archivo`. Si no está ahí, se busca en `assets/fonts/`. El primer cliente usa Poppins SemiBold (licencia SIL OFL, incluida junto al archivo).

### Revisar un tramo

`pnpm run edit <scriptId> --pasada 3 --tramo 0:04-0:07` dibuja solo ese tramo en `tramo-4-7.mp4`, como vista previa (la arma en su propia carpeta, `render-tramo/`). No cambia el estado ni nada de lo aprobado. Para poder dibujar un tramo, `lienzo.fps` del estilo tiene que ser 24, 25, 30 o 60.

### Probar otro estilo sin tocar el tuyo

`pnpm run edit <scriptId> --pasada 3 --tramo 0:00-0:05 --estilo <archivo.json>` dibuja ese tramo con otro archivo de estilo (por ejemplo uno que importaste con `--salida`). Es solo una vista previa: no cambia `brand/estilo-video.json`, ni `subtitulos.json`, ni el estado. Si cambiaste de estilo y no tocaste `subtitulos.json`, la vista previa arma los subtítulos con el estilo nuevo; si corregiste algún texto a mano, se respeta tu plan. Con `--estilo` y sin `--tramo`, la pasada 3 completa se dibuja con ese archivo (y tendrías que aprobar con la misma opción).

### Aprobar

`pnpm run edit <scriptId> --aprobar` aprueba los subtítulos y copia `subtitulado.mp4` a `FINAL.mp4`, que es el video que el panel muestra listo para publicar. El motor nunca publica solo: el botón «Publicar» del panel es la única forma. Si cambiaste `subtitulos.json` después de revisarlo, vuelve a correr el comando antes de aprobar. Para empezar de cero: `pnpm run edit <scriptId> --pasada 3`. Ojo: eso **borra** tus correcciones a mano en `subtitulos.json`, los videos de esta pasada y el `FINAL.mp4` aprobado. Para solo mirar un estilo nuevo, usa `--tramo` (y `--estilo`): funciona también con subtítulos aprobados y no cambia nada.

Si los cortes se hicieron con una versión anterior de la herramienta, los tiempos de las palabras no alcanzan para subtítulos: el comando te pide rehacer los cortes con `pnpm run edit <scriptId> --pasada 1`.

## Pasada 4: los gráficos (gancho y cifra gigante)

Con los subtítulos aprobados, `pnpm run edit <scriptId>` sigue con los gráficos. Hay dos piezas:

- **`gancho-apilado`**: el título de los primeros segundos. Palabras grandes en Montserrat Black, en MAYÚSCULAS, una por renglón, con palabras chicas en EB Garamond cursiva entre ellas («de», «una»). Cada palabra aparece justo cuando la dices, con un pequeño pop, y el gancho se va con un `barrido` (un corte de lado) o un `destello` (un flash blanco). Empieza dentro de los primeros 3 s y dura como mucho 3 s. Sus palabras son **seguidas** (sin saltarse ninguna), la última se dice antes de que el gancho se vaya, y nunca empieza ni termina con un conector («la», «de», «una», «en»…): si una propuesta los trae en las puntas, se quitan y se avisa; si sin ellos quedan menos de 3 palabras, esa opción se descarta.
- **`cifra-gigante`**: una cifra que dijiste, enorme, con su unidad debajo en el color de acento («350» y «MILLONES»). Mientras un gráfico está en pantalla, el subtítulo de ese momento no repite sus palabras: si las dice todas, se esconde; si dice solo algunas, quedan las que el gráfico no muestra. El número se lee entero, con «mil» y «millones»: «mil doscientos metros cuadrados» sale **1.200 M²**, «un millón doscientos mil pesos» sale **1,2 MILLONES**, «trescientos cincuenta mil pesos» sale **350 MIL** y «350.000 pesos» (dicho en dígitos) sale tal cual. Nunca se muestra un pedazo de un número, un porcentaje ni un año sin unidad.

Todos los números salen de la sección `graficos` de `brand/estilo-video.json` (o del archivo de `--estilo`):

| Qué | Dónde en `graficos` | Primer cliente |
|---|---|---|
| Letra gruesa y chica del gancho | `gancho.pesada`, `gancho.chica` | Montserrat 900, EB Garamond cursiva 500 |
| Tamaño de las palabras grandes | `gancho.pesadaPx` | 115–190 px |
| Tamaño de las chicas (fracción de las grandes) | `gancho.chicaRel` | 0,5–0,6 |
| Renglones | `gancho.lineas` | 3–5 |
| Zona del gancho | `gancho.zona` | 192–672 px |
| Pop de cada palabra | `entrada.popS` | 0,2 s |
| Cómo se va | `salida.tipo` | `barrido` (0,25 s) |
| Tamaño de la cifra | `cifra.tamanoPx` | 150–420 px |
| Zona de la cifra | `cifra.zona` | 220–640 px |
| Cifras por video | `cifra.maxPorVideo` | 3 |
| Color de acento | `acento.principal`, `acento.lujo` | #F2A99C, #E8C77A |

### El flujo

1. `pnpm run edit <scriptId>`: Claude lee lo que dijiste y propone 2 o 3 ganchos hechos con tus palabras de los primeros segundos, y elige las cifras entre las que dijiste. Se imprime cada opción («Gancho 1: …») y cada cifra, y queda en `plan-graficos.json`. Todavía no se dibuja nada.
2. Elige un gancho: `pnpm run edit <scriptId> --gancho 2` (o `--aprobar --gancho 2`, es lo mismo). Aprueba el plan con esa opción (queda en `aprobacion-graficos.json`) y lo dibuja enseguida. Si el plan tiene un solo gancho, basta con `--aprobar` y después el paso 3.
3. `pnpm run edit <scriptId>` otra vez (si aprobaste solo con `--aprobar`): dibuja los gráficos sobre el video con los subtítulos y deja `graficado.mp4`. Después Claude mira entre 6 y 9 cuadros del video (la hoja con todos queda en `critico/hoja.jpg`).
4. Mira `graficado.mp4` y `critico/hoja.jpg`. Si te gusta: `pnpm run edit <scriptId> --aprobar`. Se copia a `FINAL.mp4`, el video que el panel muestra para publicar. El motor nunca publica solo.

**Cambiar de gancho** después de ver el video: `pnpm run edit <scriptId> --gancho 1`. Usa el mismo plan (con tus cambios a mano), no le pide nada nuevo a Claude y dibuja de nuevo. Sirve mientras no hayas aprobado el video.

Para empezar los gráficos de cero: `pnpm run edit <scriptId> --pasada 4`. Borra el plan (antes guarda siempre una copia con fecha, `plan-graficos.anterior-<fecha>.json`, por si lo editaste a mano), tu elección de gancho, el video de esta pasada y el video de gráficos de `FINAL.mp4`: `FINAL.mp4` vuelve a ser el video con subtítulos (ver «`FINAL.mp4` sigue a la última pasada aprobada»).

### El crítico

Claude responde seis preguntas sobre cada cuadro: ¿algún texto toca la cara?, ¿todo está dentro de la zona segura?, ¿hay texto cortado?, ¿hay una sola idea en pantalla?, ¿el subtítulo repite lo que dice un gráfico al mismo tiempo?, ¿aparecen logos o marcas reales? Lo que encuentra queda en `critico-graficos.json` y se imprime; lo grave sale primero como «Revisar: …». El crítico **solo informa**: nunca aprueba ni cambia nada.

- Si dice «corregir»: mira el cuadro que nombra en la hoja. Si tiene razón, edita `plan-graficos.json` (o elige otro gancho con `--gancho N`) y vuelve a correr. Si no, apruébalo igual: el crítico se puede equivocar.
- Si Claude no responde, el video sale igual con el aviso «No pude revisar los cuadros con Claude…»: mira la hoja y responde las seis preguntas tú.
- Revisa el mismo video como mucho 3 veces; después te pide mirar la hoja tú. Las veces que Claude no pudo responder no cuentan: quedan anotadas aparte en `critico-graficos.json` (`fallos`).

### Cómo se ve `plan-graficos.json` y cómo editarlo

```json
{
  "version": 1,
  "acento": "principal",
  "piezas": [
    { "id": "gancho", "tipo": "gancho-apilado", "capa": "delante",
      "opciones": [
        { "lineas": [ { "i": 5, "texto": "UNA", "chica": true, "px": 80 }, { "i": 6, "texto": "CASA", "chica": false, "px": 160 } ],
          "inicio": 1.07, "fin": 3.2, "salida": "barrido" } ] },
    { "id": "cifra-1", "tipo": "cifra-gigante", "capa": "delante",
      "palabras": [20], "valor": "350", "unidad": { "texto": "MILLONES", "palabras": [21] },
      "px": 300, "unidadPx": 60, "inicio": 9.6, "fin": 10.8 }
  ]
}
```

(Además trae `palabrasHuella`, `subtitulosHuella`, `estiloHuella` y `duracionS`, que la herramienta usa para saber si el plan quedó viejo: no los toques.)

- `i` y `palabras` son los números de las palabras en `words.json`. Cada renglón del gancho es una palabra que dijiste; cada cifra tiene que ser **una que dijiste**. Una palabra o una cifra que no dijiste se rechaza con un mensaje que la nombra, y no se cambia nada.
- Puedes borrar una opción de gancho o una cifra, cambiar `salida` entre `barrido` y `destello`, o mover un poco `inicio` y `fin`.
- Un plan editado necesita **una aprobación nueva** (`--gancho N`, o `--aprobar` si tiene un solo gancho): la aprobación guarda la huella del plan, y si cambió ya no vale.
- Si cambias los cortes, los subtítulos o el estilo después, un plan sin tocar se rehace solo (con un aviso); uno que editaste se conserva.

### Límites

- El texto detrás de la persona (la pieza `palabra-detras`) solo aparece si el estilo lo pide y la pasada 2 (el recorte) está aprobada.
- No hay un detector de caras: los gráficos se quedan en sus zonas y la cara la revisa el crítico, que se puede equivocar. Revisa la hoja.
- Piezas que llegan después: `titulo-calma` llega después, igual que `salida`, `palabra-detras`, `recurso-superpuesto` y `cierre-marca`.

### La tarjeta final: `brand/cierre.json`

Es opcional. **Sin este archivo no hay tarjeta** (tampoco si está apagada o sin datos): la herramienta nunca inventa un llamado, un teléfono, una dirección ni una promesa.

Lo normal es llenarla en el panel, en «Mi marca». Queda así, solo con tus datos reales (deja fuera lo que no tengas):

```json
{ "activo": true, "lema": "Tu lema", "nombre": "Tu marca", "telefono": "+57 300 123 4567", "instagram": "@tumarca" }
```

Cuando hay tarjeta, el video se alarga unos 2,5 s al final: la imagen se queda quieta (o sigue la última toma de la casa), la voz ya terminó, la música sigue y se apaga, y no hay subtítulos. La tarjeta nunca tapa la cara: si al final se ve a quien habla, va debajo de la cara, en la parte baja de la pantalla; si al final se ve una toma de la casa, va centrada. Va sobre un panel suave para que se lea encima de cualquier imagen: el logo, el lema con el color de tu marca y debajo el nombre, el teléfono y el Instagram. Si una línea es tan larga que no cabe con letra legible, la tarjeta se omite y la herramienta te avisa.

Si enciendes o apagas la tarjeta en un video que ya tenía cortes, la herramienta vuelve a empezar desde los cortes (el video cambia de largo).

### Agregar una pieza (para quien vende la herramienta)

Cada pieza es un archivo en `src/edit/piezas/` con su esquema, su validación y su HTML con CSS puro (sin GSAP ni internet), y una entrada en `PIEZAS` de `src/edit/piezas/registro.ts`. Si agregas un `tipo` al esquema sin su entrada en el registro, el código no compila.

### Las letras y sus licencias

Montserrat y EB Garamond vienen en `brand/recursos/fuentes/` con su licencia libre (SIL Open Font License, `OFL-Montserrat.txt` y `OFL-EBGaramond.txt`): se pueden usar en videos comerciales y repartir con la herramienta, siempre con su archivo de licencia al lado.

## Pasada 5: el sonido

Con los gráficos aprobados, `pnpm run edit <scriptId>` sigue con el sonido. Aquí no se le pregunta nada a Claude: todo lo decide el código con lo que ya existe.

- **Un `whoosh`** en cada corte grande (donde se quitó al menos 1 s de la toma) y en la salida del gancho.
- **Un `golpe` suave** en cada cifra gigante.
- **Una base de música con energía** debajo de toda la voz, que baja sola mientras hablas.
- **El máster**: el volumen final queda en **−14 LUFS** (lo que piden las redes) y el pico real **por debajo de −1,5 dB**, medido sobre el video terminado.

Cada efecto suena un poco **antes** de lo que se ve (30 ms) para que el oído lo sienta a tiempo. Si dos efectos quedan muy juntos, se queda el más importante (salida del gancho, después la cifra, después el corte) y el aviso te dice cuál se quitó.

**Todo el sonido lo genera el propio código de la herramienta** (síntesis con una semilla: la misma entrada da siempre el mismo sonido). No se usa ningún efecto ni canción de otra persona, ni de un paquete descargado.

Los números salen de la sección `sonido` de `brand/estilo-video.json` (o del archivo de `--estilo`):

| Qué | Dónde en `sonido` | Primer cliente |
|---|---|---|
| Efectos bajo la voz | `efectos.nivelDb` | 22 dB (entre 20 y 25) |
| Adelanto de cada efecto | `efectos.adelantoMs` | 30 ms (entre 20 y 40) |
| Separación mínima entre efectos | `efectos.separacionMinS` | 0,7 s |
| Qué cortes llevan whoosh | `efectos.cortes.modo`, `efectos.cortes.quitadoMinS` | `grandes`, 1 s (también `todos` o `ninguno`) |
| Whoosh en el gancho, golpe en la cifra | `efectos.gancho`, `efectos.cifra` | sí, sí |
| Música | `musica.modo` | `auto` (también `sintetizada` o `ninguna`) |
| Tempo de la base propia | `musica.bpm` | 122 BPM (entre 100 y 150: nunca lenta) |
| Música bajo la voz | `musica.nivelDb` | 12 dB (entre 10 y 14) |
| Cuánto baja la música mientras hablas | `musica.duckDb` | 7 dB |
| Volumen final | `master.lufs` | −14 LUFS |
| Techo del pico real | `master.picoMaxDb` | −1,5 dB (nunca más de −1) |
| Subida máxima de la voz | `master.gananciaMaxDb` | 20 dB |

### El flujo

1. `pnpm run edit <scriptId>`: arma `plan-sonido.json`, genera los efectos y la música, mezcla y mide. Deja `sonorizado.mp4` y `medicion-sonido.json`, y te dice dónde puso cada efecto, qué música usó, el volumen de tu voz y el del máster.
2. Escucha `sonorizado.mp4` con audífonos. Si te gusta: `pnpm run edit <scriptId> --aprobar`. Se copia a `FINAL.mp4`, el video que el panel muestra para publicar. El motor nunca publica solo.

Para empezar el sonido de cero: `pnpm run edit <scriptId> --pasada 5`. `FINAL.mp4` vuelve al instante al video con gráficos.

### La música: tres opciones

- **Tu propia música**: pon un archivo de audio (mp3, wav, m4a, aac, flac u ogg) en `brand/recursos/musica/` y se usa el primero por nombre, o elige uno para este video con `pnpm run edit <scriptId> --musica <archivo>`. **Esa música tiene que ser tuya o con licencia para publicarla: tú respondes por sus derechos.** La herramienta solo la lee: nunca la copia a otro lado, y esa carpeta no se sube al repositorio.
- **La base propia** (lo que pasa si no hay ningún archivo): una base sencilla con energía, generada por el código, a `musica.bpm`.
- **Sin música**: `pnpm run edit <scriptId> --sin-musica` para este video, o `musica.modo: "ninguna"` en el estilo.

Lo que eliges con `--musica` o `--sin-musica` se recuerda para ese video: si después corres `pnpm run edit <scriptId>` o `--pasada 5` sin ellas, se queda la misma música y, si nada más cambió, no se vuelve a hacer el sonido. Para cambiarla, corre otra vez con `--musica <otro archivo>` o `--sin-musica`. Para volver a lo que dice tu estilo (tu carpeta o la base propia): `pnpm run edit <scriptId> --musica estilo`. Si el archivo que elegiste ya no está, te lo digo y uso lo que dice tu estilo.

### Cómo se ve `plan-sonido.json` y cómo editarlo

```json
{
  "version": 1,
  "entradaHuella": "…",
  "duracionS": 11.6,
  "musica": { "fuente": "sintetizada", "archivo": null, "bpm": 122 },
  "eventos": [
    { "id": "gancho", "t": 2.487, "tipo": "salida-gancho", "sonido": "whoosh" },
    { "id": "corte-1", "t": 4.225, "tipo": "corte", "sonido": "whoosh" },
    { "id": "cifra-c1", "t": 9.423, "tipo": "entrada-cifra", "sonido": "golpe" }
  ]
}
```

- `t` es el segundo en que se ve el cambio (el efecto suena un poco antes). Puedes borrar un efecto, moverlo o cambiar `sonido` entre `whoosh` y `golpe`, y volver a correr `pnpm run edit <scriptId>`.
- Dos efectos más juntos que la separación mínima, un `t` fuera del video o un id repetido se rechazan con un mensaje que nombra los tiempos, y no se cambia nada.
- `musica.elegidaCon` aparece cuando elegiste la música con `--musica` o `--sin-musica`: es lo que hace que se recuerde.
- Un video lleva como máximo 60 efectos. Si salen más, se quedan la salida del gancho, las cifras y los cortes que quitaron más tiempo, y un aviso dice cuántos quité.
- Si cambias los cortes, los gráficos, el estilo o la música después, un plan sin tocar se rehace solo (con un aviso); uno que editaste se conserva y se revisa de nuevo.

### Qué dice `medicion-sonido.json`

- `vozLufs`: el volumen de tu voz (en LUFS: cuanto más cerca de 0, más fuerte).
- `efectos`: cuántos dB se bajó cada efecto para que quede 22 dB bajo la voz.
- `musica`: de dónde salió, su volumen final y cuánto baja mientras hablas.
- `ganancia`: cuánto hubo que subir o bajar todo para llegar a −14, y si se pudo hacer sin comprimir (`lineal`).
- `intentos` y `final`: lo que se midió en el video terminado. Si algo no cumple, se hace un segundo intento que corrige solo lo que falló: si el pico tocó el techo, un poco menos de volumen en los picos; si solo el volumen quedó corto o pasado, se apunta el volumen al revés de lo que se desvió. Si el segundo intento sale peor, se queda el primero.
- `cumple`: si el video terminado está en −14 LUFS (±0,5) y con el pico por debajo de −1,5 dB. Si es `false`, `motivos` dice por qué y `--aprobar` no deja aprobarlo.

### Límites

- La base propia es sencilla: escúchala. Si quieres algo mejor, usa tu propia música.
- Tu música se mezcla en mono (los dos lados iguales).
- El whoosh de un corte se ubica con un margen de ±50 ms (en el medio de la pausa entre las dos palabras): no se nota.
- La voz no puede necesitar más de 20 dB de subida: si está tan bajita, la pasada se detiene antes de mezclar y te pide grabar más cerca del micrófono. Entre 12 y 20 dB, o si la voz tiene picos muy fuertes, se mezcla igual con un aviso.

### `FINAL.mp4` sigue a la última pasada aprobada

`FINAL.mp4` es siempre el video de la pasada aprobada más alta: el de los subtítulos (pasada 3), el de los gráficos (pasada 4) o el del sonido (pasada 5). Se escribe al aprobar, de una sola vez (nunca queda a medias). Al rehacer una pasada con `--pasada N`, `FINAL.mp4` vuelve al video de la pasada aprobada anterior: rehacer la 5 deja el de gráficos, rehacer la 4 deja el de subtítulos, y rehacer la 3 lo borra. Un `FINAL.mp4` que pusiste tú (que no hizo la herramienta) nunca se pisa.

## Importar el estilo desde una ficha

La skill `copy-video-style` estudia un video de referencia y deja una ficha de una página (`style-card.md`). Este comando la lee y deja el estilo de los subtítulos listo, sin escribir el JSON a mano:

```bash
pnpm run estilo:importar <style-card.md> [--salida brand/estilo-video.json] [--fuentes <carpeta>] [--estudio <carpeta>]
```

- `--salida`: dónde guardar el estilo (por defecto `brand/estilo-video.json`). Con otra ruta no tocas el estilo que usas.
- `--fuentes`: carpeta con archivos de letras (`.ttf`, `.otf`, `.woff2`). Si la ficha pide una que está ahí, se copia a `brand/recursos/fuentes/` para que el video la encuentre. Si ya hay allí una letra con el mismo nombre, se compara el contenido del archivo (no solo el tamaño): si es idéntica se reutiliza; si es distinta, el comando se detiene sin cambiar nada y te pide cambiarle el nombre a una de las dos. Nunca se pisa ni se reutiliza en silencio una letra distinta.
- `--estudio`: la carpeta `study` del proyecto de estilo. Si trae `colors.json`, sus colores se le pasan a Claude para que los códigos de color salgan de los medidos.

Qué hace, en orden: Claude lee la ficha y rellena un formulario corto (letra y peso, mayúsculas o minúsculas, tamaño, colores, sombra, contorno, caja, una palabra o frases, zona, entrada); el programa busca la letra, calcula el resto, revisa todo con las mismas reglas del archivo de estilo y recién entonces escribe. Si Claude responde algo que no sirve, no se cambia nada y se dice por qué.

- **Respaldo:** si ya había un estilo, se guarda antes como `estilo-video.anterior-<fecha>.json` en la misma carpeta. Si el resultado es idéntico al que ya tenías, no se escribe nada.
- **Lo tuyo se queda:** el lienzo, las zonas seguras, los tiempos de cada palabra y cualquier otra sección que hayas agregado al archivo no se tocan.
- **Letras:** si la ficha nombra una letra que no tienes (por ejemplo Montserrat Black), se usa la más parecida (misma familia y peso cercano, o la que más se le parece) y el aviso te dice cuál y cómo conseguir la original.
- **Zona:** si la ficha pone los subtítulos donde Instagram los tapa, se acomodan dentro de la zona segura y se avisa.
- **Gancho y cifra:** si la ficha describe un gancho (título grande apilado) o cifras gigantes, también se copian a la sección `graficos`: las dos letras del gancho (se buscan igual que la de los subtítulos, y `--fuentes` las copia igual), el tamaño, los renglones, la zona, los tiempos, cómo sale (`barrido` o `destello`) y el color de acento. Una zona que cae donde Instagram tapa o encima de los subtítulos se acomoda y se avisa. Si la ficha no tiene gancho ni cifras, `graficos` queda como estaba.
- **Sonido:** si la ficha lo dice, se copian **solo los números** a la sección `sonido`: el tempo de la música (nunca menos de 100 BPM: una ficha con música lenta queda en 100 y se avisa), si lleva música o no, en qué cortes suena un whoosh, cuántos dB bajo la voz van los efectos y la música, y el volumen final. Un número fuera de lo permitido se acomoda al borde y se avisa. La ficha nunca cambia el techo de pico, la subida máxima de la voz, el adelanto de los efectos ni cuánto baja la música bajo la voz.
- **Texto detrás:** si la ficha dice que alguna palabra queda detrás de la persona, se prende `recorte.activo` (la pasada 2). Nunca cambia el programa de recorte ni su calidad, y si la ficha no lo dice, `recorte` queda como estaba. La palabra misma no se copia: la propone Claude en la pasada 4 con una palabra de tu video.
- **Lo que no se copia:** los logos, las transiciones, el audio del video de referencia (ni un efecto ni una canción: del sonido solo se copian números) y cualquier animación de subtítulos que no sea `aparecer`, `subir` o `pop`. Quedan en los avisos como «No pude copiar: …».

Para ver cómo queda sin cambiar tu estilo: importa con `--salida` a otro archivo y mira un tramo con `--estilo` (ver «Probar otro estilo sin tocar el tuyo»).

## Notas, reglas guardadas y estilos con nombre

### Decir lo que te molestó: `--nota`

Si algo del video no te gusta, dilo con tus palabras:

```bash
pnpm run edit <scriptId> --nota "el gancho tapa mi barbilla"
```

- La nota se guarda en `out/edit/<scriptId>/notas.json`, con su fecha, la pasada a la que va y si ya se aplicó.
- Claude solo decide **a qué pasada va** (cortes, subtítulos, gráficos o sonido). Si ya sabes cuál es, dilo con `--pasada N` (1, 3, 4 o 5) y no se le pregunta.
- Solo los cortes (pasada 1) y los gráficos (pasada 4) le piden un plan a Claude, así que solo ahí la nota llega como texto. Va como una regla para **todo el video**, no para un tramo.
- Si la nota no encaja en ninguna pasada (o Claude no responde), queda guardada «sin pasada» con el motivo y no se toca nada.

Qué pasa después depende de cómo está la pasada:

- **Todavía no se hizo:** la nota se le pasa a Claude cuando corras `pnpm run edit <scriptId>`.
- **Plan de gráficos sin aprobar y sin tocar:** se rehace ese plan ahora mismo con tu nota.
- **Ya validada o aprobada, o editaste el plan a mano:** no se rehace nada. Te muestro el comando exacto (`pnpm run edit <scriptId> --pasada 4 --nota "…"`) y qué pasadas se reabrirían. Escribir `--pasada` es tu sí. Las pasadas de antes se quedan como están.
- **Cortes:** siempre necesitan `--pasada 1`, porque se vuelve a escuchar la toma (tarda unos minutos) y se reabre todo lo que viene después.

Antes de rehacer un plan, siempre se guarda una copia con fecha (`plan-graficos.anterior-<fecha>.json`, `plan-cortes.anterior-<fecha>.json`), por si lo habías editado a mano.

Si dos notas se contradicen, vale la más reciente: Claude las recibe de la más vieja a la más nueva con esa instrucción.

### Cuando la nota pide mover un número del estilo

«Subtítulos más grandes», «la música más baja» o «el gancho más abajo» son números de tu estilo. La herramienta no los cambia sola: te propone el cambio (por ejemplo, de 56 a 64 px) y espera tu respuesta.

- `--nota-ok N`: aplica el cambio al estilo que estás usando y guarda antes una copia (`…anterior-<fecha>.json`). No rehace ninguna pasada: te dice cuáles quedaron hechas con el número viejo y el comando para rehacerlas.
- `--nota-no N`: el estilo queda igual. En cortes y gráficos la nota sigue como texto para Claude; en subtítulos y sonido no se aplica (esas pasadas las decide el estilo).
- Si el número ya está en su límite, o el estilo cambió desde la propuesta, no se aplica y te lo digo.

Los números que una nota puede mover: tamaño y altura de los subtítulos, altura del gancho y de las cifras, tamaño del gancho, zoom, volumen de los efectos y de la música.

### Ver y quitar notas

- `pnpm run edit <scriptId> --notas`: la lista numerada, con su pasada y su estado.
- `pnpm run edit <scriptId> --nota-quitar N`: la nota deja de usarse.

### Guardar notas para tus próximos videos: `brand/notas-edicion.md`

Cuando apruebas el sonido, si tuviste notas que se aplicaron, te las muestro y te digo cómo guardarlas. Si no haces nada, no las guardo solas.

```bash
pnpm run estilo:reglas --guardar <scriptId>              # solo muestra cuáles se pueden guardar
pnpm run estilo:reglas --guardar <scriptId> --todas      # las guarda todas
pnpm run estilo:reglas --guardar <scriptId> --notas 1,3  # solo esas
pnpm run estilo:reglas --guardar <scriptId> --todas --solo-estilo calma  # solo cuando uses el estilo «calma»
pnpm run estilo:reglas                                   # lista las reglas guardadas
pnpm run estilo:reglas --quitar N                        # quita una
```

- Las reglas viven en `brand/notas-edicion.md`: una sección por pasada y una línea por regla. Puedes abrirlo y editarlo a mano; las líneas que no entiendo las dejo como están.
- El archivo no existe hasta que guardas la primera regla. Ninguna regla se inventa: solo entran notas que tú escribiste y elegiste guardar.
- Cada vez que Claude planea los cortes o los gráficos, recibe las reglas guardadas de esa pasada y las notas del video. Lo de este video manda sobre las reglas guardadas.
- Una regla guardada nunca bloquea un video: si con ella el plan no sale válido, lo rehago sin las reglas guardadas (y, si hace falta, sin tus notas) y te aviso cuáles dejé fuera.

### Estilos con nombre: `estilo:guardar` y `--estilo <nombre>`

```bash
pnpm run estilo:guardar calma                      # copia brand/estilo-video.json a brand/estilos/calma.json
pnpm run estilo:guardar calma --desde <archivo>    # guarda otro archivo de estilo con ese nombre
pnpm run estilo:guardar calma --reemplazar         # cambia uno que ya existe (guarda copia del de antes)
pnpm run estilo:guardar --listar                   # los estilos que tienes
pnpm run edit <scriptId> --estilo calma            # editar este video con «calma»
```

- Los estilos guardados están en `brand/estilos/`. `actual` es siempre `brand/estilo-video.json`. `--estilo` también acepta la ruta de un archivo, como antes.
- El video recuerda con qué estilo se editó en `out/edit/<scriptId>/estilo-usado.json`: si después corres sin `--estilo`, sigue con ese y te lo dice.
- **Cambiar de estilo a mitad de un video:** si el estilo nuevo cambia algo de una pasada que ya aprobaste, me detengo y te digo qué pasadas se reabrirían y el comando (`--estilo <nombre> --pasada N`). Si el estilo nuevo es igual, o solo cambia pasadas que todavía no aprobaste, sigue sin preguntar. Rehacer los subtítulos borra lo que corregiste a mano en `subtitulos.json`.

### Lo que todavía no cubre

- Notas para el crítico de los gráficos (el que revisa los cuadros).
- Notas para un tramo del video: una nota vale para todo el video (`--tramo` sigue siendo solo una vista previa de los subtítulos).
- Notas para el recorte (pasada 2): lo decide el estilo (`recorte`).
- Una pantalla del panel para las notas: por ahora es por la Terminal (los datos ya están en `notas.json`).

## Carruseles animados

Cada lámina de un carrusel ya guardado se vuelve un video corto que se repite (1080×1350, 30 cuadros por segundo, unos 4 segundos). Usa la misma letra, colores y movimientos de tu estilo de video.

- Para armarlos: `pnpm carousel --animar <id>` (el id sale en el panel). Quedan en la carpeta del carrusel, dentro de `animado/`. Los PNG no se tocan.
- El estilo: el activo (`brand/estilo-video.json`), o uno guardado con `--estilo <nombre o archivo>`. Si no tienes estilo de video, primero créalo.
- El sonido: lo decide la sección `carrusel` del estilo. Puedes forzarlo con `--con-sonido` o `--sin-sonido`. Cada lámina con sonido queda a −14 LUFS (±0,5) con el pico por debajo de −1,5 dB, medido en el video terminado. Si una lámina no lo logra, se queda con su versión sin sonido y el aviso te dice por qué.
- Si cambias una lámina o el estilo, se rehacen solo las que cambiaron. Para rehacer todas: `--rehacer`.
- Una lámina se queda como imagen fija (su propio PNG, con una entrada y salida suaves) cuando:
  - lleva un chat, tarjetas, un flujo, una hoja de cálculo o una captura de pantalla, porque ese dibujo no se anima;
  - el título no cabe a un tamaño legible (nunca se recorta);
  - el texto no cabe: por ejemplo una lista larga que ni con las filas más chicas entra, o párrafos muy largos;
  - la cifra no cabe a tamaño gigante;
  - no pasa la última revisión antes de guardarla (dibujaría un texto que no está en el carrusel, o el loop no cerraría limpio).
  Si además falta su PNG, esa lámina no se arma y el resumen lo dice.
- El color: las láminas animadas usan el acento de tu estilo de video; las que quedan fijas muestran el color del pilar que ya tiene su PNG. Si quieres que las animadas usen también el color del pilar, pon `"acento": "pilar"` en la sección `carrusel` del estilo.
- Para que la corrida diaria los arme sola: en `brand/carrusel.json` pon `"animado": { "activo": true }`. Si la animación falla, el carrusel del día queda igual y el resumen dice por qué. La corrida diaria le da a la animación 15 minutos como máximo (cámbialo con `"limiteMin"` dentro de `"animado"`); las láminas que no alcanzan quedan para la próxima vez o para `pnpm carousel --animar`.
- Se ven en el panel, en el carrusel, bajo «Versión animada». Nada de esto publica: tú decides si los subes.

## Lo que falta

El mapeo de este manifiesto a la herramienta de edición todavía no está construido, porque no conocemos su formato de entrada. Hasta saberlo, el manifiesto es un formato neutral pensado para leerse y adaptarse después.
