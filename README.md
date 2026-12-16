# Motor de Contenido

Tu equipo de contenido para Instagram, corriendo en tu computador (Mac o Windows) con tu propio Claude.

Cada mañana revisa qué les está funcionando a las cuentas de referencia de tu nicho, arma el plan del día y escribe con tu voz los guiones de los reels y los carruseles. Todo queda en un panel donde grabas con teleprompter, revisas y publicas con un toque. También detecta quién comenta tu palabra clave y te deja la respuesta lista, y aprende de tus métricas para ajustar el plan.

## Empezar

1. Descarga esta carpeta en tu computador.
2. Ábrela con Claude Code (en la app de Claude, pestaña Code, elige esta carpeta; o en la Terminal: `cd` a la carpeta y `claude`).
3. Escribe **/instalar**.

Claude te guía paso a paso: revisa tu computador, te entrevista para armar tu marca, te ayuda a conectar Instagram, Apify y Cloudflare, prueba todo y deja las tareas automáticas andando. Tarda de 1 a 2 horas y se puede hacer por partes.

Las guías de cada servicio están en [docs/APIS.md](docs/APIS.md).

## Qué necesitas

- Una Mac, o un PC con Windows 10 u 11, que esté encendido en las mañanas.
- Claude Code con tu plan de Claude (Pro para empezar).
- Una cuenta de Instagram profesional.
- Una tarjeta para Apify y Cloudflare (ambos tienen plan gratis o muy barato para empezar).

## Reglas de seguridad

- Tus claves viven solo en el archivo `.env` de tu computador. Nunca se pegan en un chat.
- La herramienta nunca publica sola: tú revisas y tocas "Publicar".
- El panel solo se abre en tu computador y, si quieres, en tus dispositivos por Tailscale. Nunca en internet.

## Para desarrolladores

TypeScript estricto (ESM) sobre Node 22+, pnpm, Vitest y libSQL. `pnpm test` y `pnpm typecheck`. Más detalle en `CLAUDE.md`.
