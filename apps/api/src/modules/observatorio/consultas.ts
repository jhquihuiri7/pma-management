/**
 * Observatorio Territorial de Galápagos — lectura del catálogo y de los valores
 * vigentes. Los datos los escribe el servicio Python (services/observatorio-etl);
 * aquí solo se consultan y se gestiona el ciclo de las cargas.
 *
 * Se usa SQL directo (pg) porque las consultas son analíticas (DISTINCT ON,
 * ventanas, jsonb) y la vista obs_valores_vigentes no tiene modelo en Drizzle.
 */
import { getPool } from "../../db/client.js";
import { NotFound } from "../../lib/errors.js";

export type PeriodoTipo = "dia" | "mes" | "trimestre" | "semestre" | "anio" | "anio_lectivo" | "censo" | "corte";

export interface Indicador {
  codigo: string;
  tematica: string;
  nombre: string;
  definicion: string;
  formula: string;
  unidad: string;
  decimales: number;
  sentido: "ascendente" | "descendente" | "neutro";
  agregacion: "suma" | "promedio" | "ninguna";
  periodicidad: string;
  nivelMinimo: string;
  fuenteTexto: string;
  ods: string[];
  fase: number;
  tipo: "principal" | "auxiliar";
  sensible: boolean;
  notasCalidad: string;
  metaValor: number | null;
  metaAnio: number | null;
  responsable: string;
  orden: number;
  politicasPg2030: string[];
  actualizadoEn: string;
}

export interface ValorVigente {
  indicador: string;
  territorio: string;
  periodoTipo: PeriodoTipo;
  inicio: string;
  fin: string;
  etiqueta: string;
  desagregacion: Record<string, string>;
  clave: string;
  valor: number | null;
  numerador: number | null;
  denominador: number | null;
  nCasos: number | null;
  calidad: "buena" | "aceptable" | "baja" | "suprimido";
  nota: string | null;
  fuente: string | null;
  cargaId: string;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const fecha = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Prioridad para elegir qué tipo de periodo muestra el panel de un indicador. */
const PRIORIDAD_PERIODO: Record<PeriodoTipo, number> = {
  anio: 1, anio_lectivo: 2, censo: 3, corte: 4, mes: 5, trimestre: 6, semestre: 7, dia: 8,
};

export function filaAValor(r: Record<string, unknown>): ValorVigente {
  // Una celda suprimida (1 a 4 casos en un indicador sensible) no sale con ninguna
  // cifra, aunque una carga vieja o un adaptador las haya guardado: todo valor que
  // llega al panel, a las series, al mapa o al CSV pasa por aquí.
  const suprimido = r.calidad === "suprimido";
  const cifra = (v: unknown) => (suprimido ? null : num(v));
  return {
    indicador: String(r.indicador_codigo),
    territorio: String(r.territorio_codigo),
    periodoTipo: r.periodo_tipo as PeriodoTipo,
    inicio: fecha(r.periodo_inicio),
    fin: fecha(r.periodo_fin),
    etiqueta: String(r.periodo_etiqueta),
    desagregacion: (r.desagregacion as Record<string, string>) ?? {},
    clave: String(r.clave ?? ""),
    valor: cifra(r.valor),
    numerador: cifra(r.numerador),
    denominador: cifra(r.denominador),
    nCasos: cifra(r.n_casos),
    calidad: r.calidad as ValorVigente["calidad"],
    nota: (r.nota as string | null) ?? null,
    fuente: (r.fuente_codigo as string | null) ?? null,
    cargaId: String(r.carga_id),
  };
}

function filaAIndicador(r: Record<string, unknown>): Indicador {
  return {
    codigo: String(r.codigo),
    tematica: String(r.tematica_codigo),
    nombre: String(r.nombre),
    definicion: String(r.definicion ?? ""),
    formula: String(r.formula ?? ""),
    unidad: String(r.unidad),
    decimales: Number(r.decimales ?? 0),
    sentido: r.sentido as Indicador["sentido"],
    agregacion: r.agregacion as Indicador["agregacion"],
    periodicidad: String(r.periodicidad),
    nivelMinimo: String(r.nivel_minimo),
    fuenteTexto: String(r.fuente_texto ?? ""),
    ods: (r.ods as string[]) ?? [],
    fase: Number(r.fase),
    tipo: r.tipo as Indicador["tipo"],
    sensible: Boolean(r.sensible),
    notasCalidad: String(r.notas_calidad ?? ""),
    metaValor: num(r.meta_valor),
    metaAnio: num(r.meta_anio),
    responsable: String(r.responsable ?? ""),
    orden: Number(r.orden ?? 0),
    politicasPg2030: ((r.politicas as string[] | null) ?? []).filter(Boolean),
    actualizadoEn: r.actualizado_en instanceof Date ? r.actualizado_en.toISOString() : String(r.actualizado_en ?? ""),
  };
}

const SQL_INDICADORES = `
  SELECT i.*, COALESCE(array_agg(p.politica_codigo ORDER BY p.politica_codigo) FILTER (WHERE p.politica_codigo IS NOT NULL), '{}') AS politicas
  FROM obs_indicadores i LEFT JOIN obs_indicador_pg2030 p ON p.indicador_codigo = i.codigo`;

export async function getCatalogo() {
  const pool = getPool();
  const [tematicas, indicadores, territorios, fuentes, cobertura] = await Promise.all([
    pool.query(`SELECT codigo, eje, nombre, descripcion, orden FROM obs_tematicas ORDER BY orden`),
    pool.query(`${SQL_INDICADORES} GROUP BY i.codigo ORDER BY i.orden`),
    pool.query(`SELECT codigo, nivel, nombre, padre, dpa, lat, lon, orden FROM obs_territorios ORDER BY orden`),
    pool.query(`SELECT codigo, institucion, nombre, descripcion, url, periodicidad, indicadores, activa, orden FROM obs_fuentes ORDER BY orden`),
    pool.query(`SELECT indicador_codigo, count(*)::int AS valores, min(periodo_inicio) AS desde, max(periodo_fin) AS hasta,
                       max(publicada_en) AS actualizado
                FROM obs_valores_vigentes GROUP BY indicador_codigo`),
  ]);
  const cob = new Map(cobertura.rows.map((r) => [r.indicador_codigo as string, {
    valores: Number(r.valores), desde: fecha(r.desde), hasta: fecha(r.hasta),
    actualizado: r.actualizado instanceof Date ? r.actualizado.toISOString() : null,
  }]));
  return {
    ejes: [
      { codigo: "territorio", nombre: "Gestión del territorio" },
      { codigo: "ambiente", nombre: "Ambiente" },
      { codigo: "riesgos", nombre: "Gestión de riesgos y seguridad" },
    ],
    tematicas: tematicas.rows,
    indicadores: indicadores.rows.map((r) => ({ ...filaAIndicador(r), cobertura: cob.get(String(r.codigo)) ?? null })),
    territorios: territorios.rows.map((r) => ({ ...r, lat: num(r.lat), lon: num(r.lon) })),
    fuentes: fuentes.rows,
  };
}

export async function getIndicador(codigo: string): Promise<Indicador> {
  const { rows } = await getPool().query(`${SQL_INDICADORES} WHERE i.codigo = $1 GROUP BY i.codigo`, [codigo]);
  if (!rows[0]) throw NotFound("Indicador no encontrado");
  return filaAIndicador(rows[0]);
}

export interface FiltroValores {
  territorios?: string[];
  periodoTipo?: PeriodoTipo;
  clave?: string | null; // null = todas las desagregaciones; "" = solo totales
  desde?: string;
  hasta?: string;
}

export async function getValores(indicador: string, f: FiltroValores = {}): Promise<ValorVigente[]> {
  const cond = ["indicador_codigo = $1"];
  const params: unknown[] = [indicador];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    cond.push(sql.replace("?", `$${params.length}`));
  };
  if (f.territorios?.length) add("territorio_codigo = ANY(?)", f.territorios);
  if (f.periodoTipo) add("periodo_tipo = ?", f.periodoTipo);
  if (f.clave !== undefined && f.clave !== null) add("clave = ?", f.clave);
  if (f.desde) add("periodo_inicio >= ?", f.desde);
  if (f.hasta) add("periodo_fin <= ?", f.hasta);
  const { rows } = await getPool().query(
    `SELECT * FROM obs_valores_vigentes WHERE ${cond.join(" AND ")}
     ORDER BY territorio_codigo, periodo_tipo, periodo_inicio, clave`,
    params,
  );
  return rows.map(filaAValor);
}

/** Resumen de lo publicado para un indicador: periodos, territorios y desagregaciones disponibles. */
export async function getDisponibilidad(indicador: string) {
  const pool = getPool();
  const [tipos, territorios, dims] = await Promise.all([
    pool.query(`SELECT periodo_tipo, count(*)::int AS n, min(periodo_inicio) AS desde, max(periodo_fin) AS hasta
                FROM obs_valores_vigentes WHERE indicador_codigo = $1 GROUP BY periodo_tipo`, [indicador]),
    pool.query(`SELECT DISTINCT territorio_codigo FROM obs_valores_vigentes WHERE indicador_codigo = $1`, [indicador]),
    pool.query(`SELECT k AS dimension, array_agg(DISTINCT v ORDER BY v) AS categorias
                FROM obs_valores_vigentes, jsonb_each_text(desagregacion) AS d(k, v)
                WHERE indicador_codigo = $1 GROUP BY k ORDER BY k`, [indicador]),
  ]);
  const periodos = tipos.rows
    .map((r) => ({ tipo: r.periodo_tipo as PeriodoTipo, valores: Number(r.n), desde: fecha(r.desde), hasta: fecha(r.hasta) }))
    .sort((a, b) => PRIORIDAD_PERIODO[a.tipo] - PRIORIDAD_PERIODO[b.tipo]);
  return {
    periodos,
    territorios: territorios.rows.map((r) => String(r.territorio_codigo)),
    desagregaciones: dims.rows.map((r) => ({ dimension: String(r.dimension), categorias: r.categorias as string[] })),
  };
}

export interface TarjetaPanel {
  indicador: string;
  territorio: string;
  periodoTipo: PeriodoTipo | null;
  actual: ValorVigente | null;
  anterior: ValorVigente | null;
  serie: Array<{ etiqueta: string; inicio: string; valor: number | null; calidad: string }>;
  /** Si el indicador solo se publica desagregado: la categoría que muestra la tarjeta. */
  categoria: string | null;
}

/**
 * Una tarjeta por indicador principal: último valor total publicado para el
 * territorio pedido (o, si no hay a ese nivel, el de la provincia), el anterior
 * comparable y los últimos 12 puntos de la serie para la línea de tendencia.
 *
 * Indicadores que no se publican a ese nivel ni más arriba (clima por estación, mareas
 * por puerto, índices por cantón): la tarjeta muestra el territorio de abajo con los
 * datos más recientes. Indicadores que solo se publican desagregados (defunciones por
 * causa, precios por producto): la categoría con la serie más larga y, a igualdad, la
 * de mayor valor reciente.
 */
export async function getPanel(territorio: string): Promise<TarjetaPanel[]> {
  // Cadena de respaldo: parroquia → su cantón → provincia (una isla → su cantón → provincia).
  const cadena = [territorio];
  let actual: string | null = territorio;
  while (actual && actual !== "20" && cadena.length < 4) {
    const res: { rows: Array<{ padre: string | null }> } = await getPool().query(`SELECT padre FROM obs_territorios WHERE codigo = $1`, [actual]);
    const p = res.rows;
    actual = (p[0]?.padre as string | null) ?? null;
    if (actual && actual !== "EC") cadena.push(actual);
  }
  if (!cadena.includes("20")) cadena.push("20");
  const { rows } = await getPool().query(
    `WITH base AS (
       SELECT v.*, i.orden AS ind_orden,
              CASE v.periodo_tipo WHEN 'anio' THEN 1 WHEN 'anio_lectivo' THEN 2 WHEN 'censo' THEN 3 WHEN 'corte' THEN 4
                   WHEN 'mes' THEN 5 WHEN 'trimestre' THEN 6 WHEN 'semestre' THEN 7 ELSE 8 END AS prio
       FROM obs_valores_vigentes v JOIN obs_indicadores i ON i.codigo = v.indicador_codigo
       WHERE v.clave = '' AND i.tipo = 'principal' AND v.territorio_codigo = ANY($1)
     ), elegido AS (
       -- El territorio más cercano al pedido que tenga datos. Luego el tipo de periodo con
       -- datos más reciente (un año cerrado gana a un mes suelto del mismo año).
       SELECT DISTINCT ON (indicador_codigo) indicador_codigo, territorio_codigo, periodo_tipo
       FROM base
       ORDER BY indicador_codigo, array_position($1::text[], territorio_codigo),
                max(periodo_fin) OVER (PARTITION BY indicador_codigo, territorio_codigo, periodo_tipo) DESC, prio
     )
     SELECT b.* FROM base b JOIN elegido e USING (indicador_codigo, territorio_codigo, periodo_tipo)
     ORDER BY b.ind_orden, b.periodo_inicio`,
    [cadena],
  );
  // Los que no tienen total en la cadena: territorios de abajo o, si solo hay desagregados, una
  // categoría. Consulta aparte y solo para esos indicadores: recorrer todo lo de abajo para todos
  // los indicadores es 15 veces más lento.
  const conTarjeta = new Set(rows.map((r) => String(r.indicador_codigo)));
  const { rows: principales } = await getPool().query(`SELECT codigo FROM obs_indicadores WHERE tipo = 'principal'`);
  const faltan = principales.map((r) => String(r.codigo)).filter((c) => !conTarjeta.has(c));
  if (faltan.length) {
    const { rows: abajo } = await getPool().query(
      `WITH RECURSIVE abajo AS (
         SELECT codigo, 1 AS prof FROM obs_territorios WHERE padre = $2
         UNION ALL
         SELECT t.codigo, a.prof + 1 FROM obs_territorios t JOIN abajo a ON t.padre = a.codigo WHERE a.prof < 5
       ), base AS (
         SELECT v.*, i.orden AS ind_orden,
                CASE v.periodo_tipo WHEN 'anio' THEN 1 WHEN 'anio_lectivo' THEN 2 WHEN 'censo' THEN 3 WHEN 'corte' THEN 4
                     WHEN 'mes' THEN 5 WHEN 'trimestre' THEN 6 WHEN 'semestre' THEN 7 ELSE 8 END AS prio
         FROM obs_valores_vigentes v JOIN obs_indicadores i ON i.codigo = v.indicador_codigo
         WHERE v.indicador_codigo = ANY($3)
           AND (v.territorio_codigo = ANY($1) OR v.territorio_codigo IN (SELECT codigo FROM abajo))
       ), series AS (
         SELECT indicador_codigo, territorio_codigo, periodo_tipo, clave, min(prio) AS prio,
                array_position($1::text[], territorio_codigo) AS pos,
                (SELECT min(prof) FROM abajo WHERE abajo.codigo = base.territorio_codigo) AS prof,
                max(periodo_fin) AS fin, count(valor) AS n, (array_agg(valor ORDER BY periodo_fin DESC))[1] AS ultimo
         FROM base GROUP BY indicador_codigo, territorio_codigo, periodo_tipo, clave
       ), elegido AS (
         -- El total antes que una categoría; la cadena antes que lo de abajo; luego los datos
         -- más recientes, el tipo de periodo, el territorio más alto y la serie más larga.
         SELECT DISTINCT ON (indicador_codigo) indicador_codigo, territorio_codigo, periodo_tipo, clave
         FROM series
         ORDER BY indicador_codigo, (clave <> ''), pos NULLS LAST, fin DESC, prio, prof NULLS FIRST, n DESC,
                  ultimo DESC NULLS LAST, territorio_codigo, clave
       )
       SELECT b.* FROM base b JOIN elegido e USING (indicador_codigo, territorio_codigo, periodo_tipo, clave)
       ORDER BY b.ind_orden, b.periodo_inicio`,
      [cadena, territorio, faltan],
    );
    rows.push(...abajo);
  }
  const porIndicador = new Map<string, ValorVigente[]>();
  for (const r of rows) {
    const v = filaAValor(r);
    const lista = porIndicador.get(v.indicador) ?? [];
    lista.push(v);
    porIndicador.set(v.indicador, lista);
  }
  return [...porIndicador.entries()].map(([indicador, serie]) => {
    const conValor = serie.filter((s) => s.valor !== null);
    const actual = conValor.at(-1) ?? serie.at(-1) ?? null;
    const anterior = conValor.length > 1 ? conValor.at(-2)! : null;
    return {
      indicador,
      territorio: actual?.territorio ?? territorio,
      periodoTipo: actual?.periodoTipo ?? null,
      actual,
      anterior,
      serie: serie.slice(-12).map((s) => ({ etiqueta: s.etiqueta, inicio: s.inicio, valor: s.valor, calidad: s.calidad })),
      categoria: actual?.clave ? Object.values(actual.desagregacion).join(" · ") || null : null,
    };
  });
}

/** Valores de un periodo para todos los territorios de un nivel (para el mapa y el ranking). */
export async function getCorte(indicador: string, periodoTipo: PeriodoTipo, inicio: string, clave = "") {
  const { rows } = await getPool().query(
    `SELECT v.*, t.nivel, t.nombre AS territorio_nombre FROM obs_valores_vigentes v
     JOIN obs_territorios t ON t.codigo = v.territorio_codigo
     WHERE v.indicador_codigo = $1 AND v.periodo_tipo = $2 AND v.periodo_inicio = $3 AND v.clave = $4
     ORDER BY t.orden`,
    [indicador, periodoTipo, inicio, clave],
  );
  return rows.map((r) => ({ ...filaAValor(r), nivel: String(r.nivel), territorioNombre: String(r.territorio_nombre) }));
}
