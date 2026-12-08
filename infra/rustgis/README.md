# RustGIS Web para el Workspace del Geoportal

Imagen `pma-management/rustgis:<tag>`: la versión fijada de [RustGIS](https://github.com/opengeos/RustGIS)
(`v0.5.0`, commit `a5603d1`) con parches propios (`patches/`, aplicados en orden), servida por
nginx en el puerto 8080. El nginx del geoportal la publica en `https://<dominio>/geo/workspace/app/`
y la página `/geo/workspace` la embebe con `?embed` (ver `docs/plan-integracion-rustgis.md`).

## Qué cambia `patches/0001-sigtar-embed.patch`

Solo `apps/rustgis-web/src/{embed,web}.rs`, en modo `?embed`:

1. **Asistente preconfigurado.** Arranca con el proveedor «OpenAI-compatible», la dirección
   `<origen de la página>/api-proxy/geo/workspace/ai/v1` y el modelo `sigtar-asistente`
   (`RUSTGIS_EMBED_ASSISTANT_PATH` y `RUSTGIS_EMBED_ASSISTANT_MODEL` al compilar). La clave del
   proveedor vive solo en el servidor; el proxy traduce el alias al modelo real
   (`WORKSPACE_AI_MODEL`), así que cambiar de modelo no exige recompilar. La dirección no se
   puede fijar desde la página que enmarca la app.
2. **Capa activa en el proyecto.** El proyecto que RustGIS envía a la página lleva la capa activa
   (o la capa de teselas seleccionada) en `maps[active_map].sigtar_active`, un cambio de capa
   activa también se envía, y al recibir un proyecto con ese campo la capa vuelve a quedar activa.
   Las versiones sin parche ignoran el campo.
3. **Acuse al abrir un proyecto.** `{"rustgis":"project","id":…,"text":…}` recibe
   `{"rustgis":"result","id":…,"ok":…}`, así la página sabe si el proyecto abrió.

## Qué cambia `patches/0002-sigtar-series-export.patch`

Exportar e Imprimir un diseño con **serie de mapas** en el navegador (`crates/ui-egui/src/seriesexport.rs`,
dos funciones públicas nuevas en `crates/engine/src/cmd/layout.rs`, textos en `i18n/es.tsv`).
RustGIS 0.5 dibuja todas las páginas de la serie (hasta 500) de una vez en el único hilo de la
página: con una serie sobre `Predios_PuertoAyora` (3885 predios) la pestaña, y el geoportal que la
embebe, quedaron congelados 223 s, y los datos leídos por rango de cada página no podían llegar
mientras tanto. Con el parche:

- Un diálogo pregunta si exportar **solo la página actual** (inmediato, como antes) o la **serie
  completa**.
- La serie completa se dibuja una página por cuadro, cada una de nuevo cuando llegan los datos que
  pidió (teselas, entidades por rango; hasta 20 s por página), con barra de progreso y «Cancelar».
- Si se abre otro proyecto a mitad, la exportación se detiene sin tocarlo; si el PDF pasa del
  límite de memoria (256 MB), se descarga con las páginas hechas y se avisa.
- El diseño vuelve a quedar como estaba, termine como termine. La app de escritorio no cambia.

## Qué cambia `patches/0003-sigtar-streamed-reads.patch`

Las capas leídas por rango desde su dirección (los FlatGeobuf del catálogo, y las de un mapa
abierto desde el geoportal) a veces **no se dibujaban nunca**: el navegador traía todos los
datos, la capa seguía marcada en el panel, y no aparecía en ninguna vista. También dejaban de
verse capas ya dibujadas al añadir otra. Pasaba en cerca de 1 de cada 4 capas añadidas, siempre
que el mapa tuviera una capa de teselas (el mapa base OpenFreeMap ya lo es); sin teselas, nunca.

Causa (`crates/ui-egui/src/mapview.rs`, `crates/map/src/source.rs`): con teselas, cada cuadro
asentado se dibuja sobre una copia del mapa. La copia comparte con el mapa la lectura en curso de
cada capa, y la primera que la consulta se queda con el resultado. Si era la copia, el mapa
esperaba para siempre una lectura que ya no iba a llegar y no volvía a pedir la vista. Con el
parche:

- La vista se lee en el mapa mismo antes de copiarlo, también en vista plana (ya se hacía en
  vista inclinada): la copia se dibuja en el mismo cuadro y ya no alcanza una lectura terminada.
- Si aun así otra copia (un paso de deshacer, por ejemplo) toma el resultado, el mapa lo olvida y
  vuelve a leer, desde los bytes que ya llegaron.
- Una lectura fallida (un 401 de sesión, un corte de red) ya no deja la capa en blanco en todas
  las vistas: se vuelve a leer al moverse.

## Qué cambia `patches/0004-sigtar-add-style.patch`

`ui.addUrl` acepta dos parámetros más desde la página:

- `renderer` y `labels`, con la forma que llevan en un proyecto, para una capa leída por rango.
  La página manda el estilo de la capa en el geoportal (`apps/web/components/geo/rustgis/rustgisStyle.ts`,
  el mismo que usa la API al abrir un mapa). Sin él, RustGIS dibuja un polígono nuevo opaco y tapa
  todo lo añadido antes.
- `top: false` para un GeoTIFF: queda bajo las capas del mapa, sobre los mapas base, como en un
  mapa abierto desde el geoportal (sin el parámetro, RustGIS lo pone encima de todo).

Los tres van declarados en `layer.addUrl` (a donde `ui.addUrl` los pasa): sin eso RustGIS los usa
igual, pero avisa en la barra de estado «layer.addUrl ignores 'top'…» cada vez que se añade una
capa desde el catálogo.

Una versión de RustGIS sin el parche ignora los parámetros y se comporta como antes.

## Qué cambia `patches/0005-sigtar-range-reads.patch`

Solo `apps/rustgis-web/src/web.rs` (`fetch_bytes`, el `fetch` del navegador). Una capa leída por
rango desde el catálogo (p. ej. `encañadas_galapagos_Pol`, 539 polígonos, FlatGeobuf de 4,9 MB)
a veces **no se dibujaba nunca** y su tabla de atributos salía vacía. Solo volvía a leerse al
añadir otra capa, porque eso reparte de nuevo la memoria y reinicia todas las lecturas.

Causa: RustGIS lee la capa en rondas de pedidos de rango simultáneos al mismo URL (la muestra
inicial de 64 entidades son 59 a la vez) y no sigue hasta que responden todos. La caché HTTP de
Chrome atiende los pedidos a un mismo URL de uno en uno: mientras uno de rango sigue pendiente,
los demás de ese archivo esperan detrás. En Chrome de Windows uno de ellos se queda pendiente
para siempre. Los datos se piden sin tiempo límite, así que la ronda no terminaba nunca y la capa
quedaba en blanco. Visto en producción el 2026-12-07 y el 2026-12-08 (Chrome 158, Windows): 59 de
60 pedidos llegaron a nginx y no hubo más. PMTiles lee por rango con `cache: "no-store"` en
Chromium para Windows por el mismo motivo. Con el parche:

- Todo pedido con `Range` se hace con `cache: "no-store"`: no pasa por la caché HTTP del navegador
  ni por su bloqueo. RustGIS guarda en memoria lo que ya trajo, así que la sesión no vuelve a pedirlo.
- Un pedido de rango de datos sin respuesta en 20 s se aborta y se da por descartado: su lectura
  lo pide otra vez en la ronda siguiente, en vez de esperar para siempre.

Las teselas y las descargas completas no cambian.

Los archivos modificados llevan comentarios «SIGTAR» y los parches se sirven junto a la app en
`/geo/workspace/app/sigtar-patches/` (Apache-2.0 §4). `LICENSE` y `THIRD-PARTY-LICENSES.txt` de
RustGIS se sirven tal cual.

## Compilar

```bash
infra/rustgis/build.sh          # pma-management/rustgis:prod
infra/rustgis/build.sh dev      # pma-management/rustgis:dev (dev y prod con etiquetas distintas)
```

**No usar `docker build` con `Dockerfile.ci` en el servidor de producción.** El perfil `web` de
RustGIS enlaza con LTO completo y el 2026-11-04 agotó los 11 GB del servidor (la API de Galápagos
Previene falló sus comprobaciones de salud durante unos minutos). `build.sh` compila dentro de un
contenedor con tope de memoria **sin swap** (`RUSTGIS_BUILD_MEMORY`, 4500m por defecto) y de CPU
(`RUSTGIS_BUILD_CPUS`, 2), con LTO «thin»: si no le alcanza, muere el contenedor de compilación,
no los servicios. Un vigilante detiene también la compilación si la memoria disponible del
servidor baja de `RUSTGIS_BUILD_MIN_AVAILABLE_MB` (1200). El paso más exigente es `wasm-bindgen`
sobre el módulo de ~63 MB: pico medido de 3,1 GB (con 3g murió). Las cachés de cargo y del
directorio `target` quedan en volúmenes Docker (`sigtar-rustgis-*`), así que una recompilación
tras cambiar el parche es mucho más rápida: solo se recompila `rustgis-web`.

`Dockerfile.ci` es la compilación completa original (LTO completo, WebAssembly más pequeño) para
una máquina con ≥ 16 GB de RAM.

## Actualizar RustGIS

1. Cambiar `RUSTGIS_REF`/`RUSTGIS_COMMIT` en `build.sh`, `Dockerfile` y `Dockerfile.ci`.
2. Regenerar los parches sobre la nueva versión (o comprobar que `git apply --check` pasa con cada uno) y revisar
   que `embed.rs` siga aceptando `ui.addUrl`/`ui.openUrl` desde la página.
3. Revisar `apps/api/src/modules/geo/rustgisProject.ts` contra el formato de proyecto nuevo.
4. Repetir las pruebas de `docs/plan-integracion-rustgis.md` §8.1 antes de desplegar.
