# Observatorio Territorial de Galápagos (OTG)

Módulo del SIGTAR (`app_key = observatorio`, ruta web `/observatorio`) que reúne los
indicadores territoriales de Galápagos de las bases que entregan las instituciones,
los estandariza y los publica por eje, temática, cantón y parroquia. Implementa el
*Plan de indicadores territoriales de Galápagos para el SIGTAR* (92 indicadores en
tres fases).

## Arquitectura

```
web (Next.js)  ──►  api (Fastify)  ──►  Postgres  ◄──  observatorio-etl (Python)
  /observatorio       /observatorio     obs_* tablas       cola de cargas
                         │                                       │
                         └──── NAS: observatorio/cargas/<id>/<archivo original> ──┘
```

1. Un usuario con el módulo sube el archivo tal como lo entregó la institución
   (CSV, XLSX, XLS u ODS, hasta 800 MB). La API lo guarda en el NAS, calcula su
   SHA-256 (rechaza duplicados) y crea la carga en estado `pendiente`.
2. El servicio `observatorio-etl` toma la carga (`FOR UPDATE SKIP LOCKED`),
   reconoce la fuente por el nombre/carpeta (o la que eligió el usuario), la lee,
   limpia y valida, y escribe valores (`obs_valores`) e incidencias
   (`obs_incidencias`). Queda `validada` o `con_errores`.
3. Un administrador revisa incidencias y totales y la **publica**, la **rechaza** o,
   si ya estaba publicada, la **retira**. Nada se borra: la vista
   `obs_valores_vigentes` muestra, para cada clave, el valor de la carga publicada
   más reciente (un valor `aceptable` no tapa a uno completo).
4. Tras cada publicación o retiro el ETL recalcula los **derivados** (tasas por
   habitante, totales anuales desde meses publicados en archivos distintos,
   totales que llegan en partes) como una carga propia `obs_derivados`.
5. `GOB-06` (avance del Plan Galápagos 2030) se calcula en vivo desde el módulo PG2030.

## Modelo de datos (migraciones 0050 y 0051)

- `obs_territorios`: país, provincia 20, cantones 2001–2003, 8 parroquias (códigos
  DPA como texto), 5 islas `ISL-*`, 2 puertos `PTO-*`, 18 estaciones INAMHI `EST-*`.
- `obs_equivalencias`: códigos propios de las fuentes (SRI 420xx, capitanías,
  puertos de la DPNG, mareógrafos, lugares de inspección de la ABG).
- `obs_tematicas` (15), `obs_indicadores` (92 principales + 8 auxiliares),
  `obs_indicador_pg2030`, `obs_fuentes` (una por adaptador).
- `obs_cargas`, `obs_incidencias`, `obs_valores` (formato largo: indicador,
  territorio, periodo, desagregación jsonb, valor, numerador, denominador,
  n_casos, calidad, nota).

La semilla 0051 la genera `services/observatorio-etl/scripts/generar_semilla.py`;
el worker además sincroniza territorios, temáticas y fuentes al arrancar e inserta
indicadores nuevos sin tocar fichas editadas desde la web.

## Reglas de calidad (todas automáticas)

| Regla | Qué hace |
|---|---|
| Territorio | Solo filas de la provincia 20. Nunca se filtra por nombre de cantón sin provincia (Santa Cruz y San Cristóbal existen en El Oro, Chimborazo, etc.). Filas «Galápagos + Guayaquil» del SRI cuentan solo en el total provincial y se informan. |
| Archivos cortados | Un archivo con exactamente 65.535 o 1.048.575 filas se marca como **error** (límite de Excel): URS 2022 y zarpes DIRNEA lo están. |
| Fechas | Se descomponen año/mes/día antes de convertir: fechas imposibles (3025, 31/02) quedan fuera con incidencia. Meses aislados en los extremos del archivo con muy pocos casos (errores de digitación del año) se descartan. |
| Periodos parciales | El primer/último mes cubierto a medias queda `aceptable`. Los totales anuales solo se emiten con 12 meses completos; los años con meses en cargas distintas los suma el paso de derivados. |
| Duplicados | TCT repetidas entre hojas, AMIE repetidos, establecimientos RUC, inspecciones, organizaciones. |
| Cambios de esquema | TCT (formato del 29/05/2025), ventas SRI (tarifa 12 % → gravada/5 %), MINEDUC (encabezados con y sin guion bajo, «Desertores» → «Abandono»), MTOP (serie «2023 actualizada»). Se registra la versión en la carga. |
| Recalcular, no copiar | En las fichas con numerador y denominador el valor se recalcula: varias fichas del SNP traen el estimador en escala 0–1 en un año y 0–100 en otro. |
| Controles cruzados | DPNG contra su propio resumen anual; ventas SRI contra la suma de sus componentes; parroquias contra cantón y cantones contra provincia en el censo; camas disponibles contra dotación. |
| Confidencialidad | En indicadores sensibles, las celdas desagregadas con 1 a 4 casos se publican como `suprimido` (valor nulo). |
| Pocos casos | Tasas y promedios con menos de 20 casos quedan con calidad `baja`. |
| Revisión contra lo publicado | Al procesar, cada total se compara con el valor vigente (cambio > 10 %) y con el mismo periodo del año anterior (× 3 o ÷ 3): advertencias para el revisor. |
| Datos personales | Las bases con nombres, cédulas o RUC (TCT, RUC, detenidos) solo se agregan; no se guarda ningún dato personal. |
| Denominadores | Las tasas usan la población del año (proyección INEC cargada con la plantilla) o, a ±2 años del censo, la población censal 2022 con calidad `aceptable`. Fuera de esa ventana la tasa no se calcula. |

## Fuentes con adaptador

| Institución | Base | Indicadores |
|---|---|---|
| CGREG | Registro TCT · Convenios | TUR-02, POB-07, TUR-07 · GOB-03 |
| DPNG | Base histórica de visitantes | TUR-01 |
| MINTUR / MPCEI | Catastro nacional · Catastro de alojamiento | TUR-06 · TUR-04, TUR-05 |
| SRI | Recaudación · Ventas · Activos · Inscripciones · Cierres · RUC · Vehículos nuevos | GOB-05 · ECO-01 · ECO-03 · ECO-04 · ECO-02/03 · CON-03 |
| MINEDUC | AMIE inicio · AMIE fin | EDU-01, EDU-02, EDU-03 · EDU-05 |
| INEC | Nacidos vivos · Defunciones · Matrimonios · Divorcios · Camas y egresos | AUX-NAC, POB-05 · AUX-DEF, SAL-05 · AUX-MAT · AUX-DIV · AUX-CAM, SAL-08 |
| ECU 911 · MDI · SNGR | Incidentes · Homicidios · Detenidos · Desaparecidos · Comités | RIE-01 · AUX-HOM · SEG-02 · SEG-03 · RIE-03 |
| ABG | Retenciones · Plaguicidas · Casco · Caracol · Esterilización · Vacunación · Granjas | BIO-01 a BIO-07 |
| CONADIS / MIES / MDH / SDH / STECSDI / URS | Discapacidad · BJGL · Bonos · Usuarios · Atenciones · Gestantes con alerta · Registro Social | INC-01, INC-03, INC-04, INC-02, INC-05, SAL-06, INC-06 |
| INAMHI · INOCAR · DIRNEA | Precipitación y temperatura · Mareas · Zarpes y certificados | CLI-01, CLI-02 · CLI-03 · CON-04, CON-05 |
| CNC · SNP · CNII · SUIOS · MINTEL · CNT · MTOP | ICO · ICM · Consejos y juntas · Organizaciones · Ciudades inteligentes · Cobertura SMA · Red vial | GOB-01, GOB-02, GOB-04, GOB-07, CON-02, CON-01, CON-06 |
| MDT · CFN · MPCEIP · SENESCYT · INEVAL | Contratos · Crédito CFN · Mipymes y artesanos · Oferta académica · Ser Bachiller | ECO-06, ECO-05, ECO-09, EDU-07, EDU-06 |
| MAATE | SNAP · Superficie bajo conservación · Superficie DPA | AMB-01, AUX-SUP |
| SNP (carpeta PRESIDENCIA) | Censo 2022 (población, migración, servicios, vivienda) · fichas ENEMDU, MSP y MINEDUC · femicidios · homicidios · crédito · crédito agropecuario · REEM | POB-01, POB-02, VIV-01 a VIV-06, SAL-01, SAL-02, SAL-04, EDU-04, SEG-04, AUX-HOM, ECO-05, ECO-08, ECO-07 |
| Derivados | Calculados por el observatorio | POB-03, POB-04, POB-06, SAL-03, SAL-07, TUR-03, RIE-02, SEG-01, AMB-02 |
| Plantilla estándar | Cualquier indicador del catálogo | GAD (AGU-01, RES-01), Elecgalápagos/ARCERNNR (ENE-01 a 03), SNGR (RIE-04), ANT (SEG-05), Armada (SEG-06), proyecciones de población |

La carga inicial con la carpeta `G. DATOS` publicó 123 archivos; 75 de los 92
indicadores tienen datos y GOB-06 se calcula en vivo.

### Lo que no se pudo cargar y por qué

- **URS 2022** y **zarpes DIRNEA**: archivos cortados en el límite de Excel. Pedir las bases originales.
- **MINTEL 2024**: los cantones de Galápagos tienen todas las respuestas en N/D.
- **ICO provincial**: Galápagos no tiene GAD provincial; el CNC no evalúa al CGREG.
- **Comités comunitarios 2025** y **autorizaciones de agua 2022**: no registran Galápagos.
- **Egresos hospitalarios y RAS**: solo llegó el diccionario (egresos se toma del registro de camas).
- **Precios MAG**: no hay mercados de Galápagos en el SIPA.
- **Fase 3 (energía, agua, residuos, exposición a amenazas, siniestros, emergencias marítimas)**: dependen de datos de GAD, Elecgalápagos, SNGR, ANT y la Armada; se cargan con la plantilla.
- **RIE-02** necesita la población de 2026: al cargar la proyección del INEC con la plantilla (`POB-01`, periodo `2026`) se calcula sola.

## Operación

```bash
# Servicio (docker compose): procesa la cola y recalcula derivados
docker compose up -d observatorio-etl

# Carga inicial: copie la carpeta de datos al NAS y ejecútela dentro del contenedor
docker compose run --rm observatorio-etl \
  python -m observatorio_etl cargar-carpeta "/data/storage/observatorio/inicial/G. DATOS" --publicar

# Diagnóstico sin base de datos
python -m observatorio_etl detectar "G. DATOS"
python -m observatorio_etl probar "G. DATOS/SRI/sri_ventas_2024.csv"
python scripts/ver.py archivo.xlsx      # columnas y primeras filas con el lector del ETL
python scripts/crudo.py archivo.xlsx hoja   # filas crudas de un tabulado

# Pruebas
cd services/observatorio-etl && python -m pytest -q
npm test --workspace=@pma/api -- src/tests/observatorioRoutes.integration.test.ts
```

`cargar-carpeta` ignora diccionarios y metadatos (`_dd_`, `diccionario`,
`metadato`, `.ods` de documentación), no vuelve a cargar un archivo con el mismo
SHA-256 y solo publica las cargas sin errores.

### Agregar una fuente

1. Escriba una función en `observatorio_etl/adaptadores/<modulo>.py` con el
   decorador `@fuente(codigo, institución, nombre, patrón, indicadores)`.
2. Use `leer`, `columna`, `ubicar` (territorio), `emitir` / `emitir_razon` /
   `emitir_tabla` y anote cada descarte con `res.descartar(...)`.
3. Pruébela con `scripts/probar.py` sobre el archivo real; agregue una prueba en `tests/`.
4. Regenere la semilla (`scripts/generar_semilla.py`) si cambió el catálogo.
