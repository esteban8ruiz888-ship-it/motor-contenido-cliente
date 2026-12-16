# Métricas propias

`pnpm metrics` guarda un snapshot de las métricas de tus posts y, cuando corresponde, completa las
ventanas de edad: **1 h, 24 h, 72 h, 7 d y 30 d** después de publicar. Corrélo seguido (por ejemplo cada
hora o una vez al día): cada corrida guarda como mucho un snapshot por ventana y por post.

```
pnpm metrics --csv metricas.csv --handle tu_usuario
pnpm metrics --handle tu_usuario            # usa la Graph API (IG_GRAPH_TOKEN e IG_USER_ID)
pnpm metrics --csv metricas.csv --now 2026-11-02T10:30:00Z
```

`--handle` puede reemplazarse por `OWN_HANDLE` en el entorno.

## Formato del CSV

Primera fila con los nombres de columna (el orden es libre; las columnas extra se ignoran):

```
external_id,url,published_at,kind,duration_s,views,likes,comments,shares,saves,reach,caption
```

- Obligatorias: `external_id`, `published_at` (ISO 8601) y `kind` (`reel`, `carousel`, `image` o `video`).
- Las celdas numéricas pueden quedar vacías (dato desconocido); si no, deben ser números no negativos.
- Los campos con comas, comillas o saltos de línea van entre comillas dobles; una comilla literal se escribe `""`.
- Una fila inválida se informa con su número de línea (la cabecera es la línea 1) y no frena el resto.

Ejemplo:

```csv
external_id,url,published_at,kind,duration_s,views,likes,comments,shares,saves,reach,caption
own-1,https://www.instagram.com/reel/Own1/,2026-11-01T10:00:00Z,reel,31.5,5200,310,14,22,40,4100,"Automatizá esto, sin código"
own-2,https://www.instagram.com/p/Own2/,2026-11-02T10:00:00Z,carousel,,,120,8,,15,,"Dijo ""nunca"" y lo hizo"
own-3,https://www.instagram.com/p/Own3/,2026-11-03T10:00:00Z,image,,,45,2,,,,Foto del setup
```

## Vincular posts con guiones

Un post se vincula a un guion en estado `filmed` o `published` cuando el pie del post contiene la marca
`#mc-` seguida de los primeros 8 caracteres del id del guion, o cuando contiene el título o el hook del
guion. Si el pie coincide con más de un guion, no se vincula ninguno.

## Instagram Graph API

Configurarla es tarea tuya: hace falta una cuenta business o creator, una app de Meta y un token de
larga duración. Después cargá `IG_GRAPH_TOKEN` e `IG_USER_ID` en `.env`. El adaptador se escribió de
memoria y todavía no se probó contra la API real: revisá rutas, campos y nombres de métricas en el
primer uso real (ver el comentario al inicio de `src/metrics/instagram-graph.ts`).
