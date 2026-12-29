import { createZip } from "./zip.js";

/**
 * Small .xlsx writer: only what the PMA report needs (styles, tables, formulas
 * with their computed value, drop-down lists, conditional formats and stacked
 * bar charts). The free `xlsx` package writes neither styles nor charts.
 *
 * Every formula is written together with the value it has when the file is
 * created: Excel opens downloads in Protected View, where nothing is
 * recalculated and a formula without a stored value reads as empty.
 */

export type Estilo = {
  negrita?: boolean;
  cursiva?: boolean;
  subrayado?: boolean;
  tamano?: number;
  /** RRGGBB, as every colour here. */
  color?: string;
  fondo?: string;
  borde?: string;
  formato?: string;
  horizontal?: "left" | "center" | "right";
  vertical?: "top" | "center";
  ajustar?: boolean;
};

export type Valor = string | number | null;
export type Celda = { v: Valor; f?: string; s?: Estilo };

export type Grafico = {
  titulo: string;
  /** Zero-based cell corners. */
  desde: { col: number; fila: number };
  hasta: { col: number; fila: number };
  horizontal?: boolean;
  categorias: { ref: string; valores: Valor[] };
  series: { ref: string; nombre: string; color: string; valores: number[] }[];
};

export type Condicional = { ref: string } & (
  | { tipo: "igual"; valor: string; color: string; fondo: string }
  | { tipo: "barra"; color: string }
);

export type Tabla = { nombre: string; ref: string; columnas: string[] };

export class Hoja {
  readonly filas = new Map<number, Map<number, Celda>>();
  readonly altos = new Map<number, number>();
  readonly anchos = new Map<number, number>();
  readonly combinadas: string[] = [];
  readonly listas: { ref: string; formula: string; titulo?: string; ayuda?: string }[] = [];
  readonly condicionales: Condicional[] = [];
  readonly graficos: Grafico[] = [];
  tabla?: Tabla;
  /** First cell that scrolls, e.g. "C5". */
  congelar?: string;
  color?: string;
  oculta = false;
  cuadricula = true;
  zoom = 100;

  constructor(readonly nombre: string) {}

  /** One-based row and column. */
  poner(fila: number, col: number, v: Valor, s?: Estilo, f?: string): void {
    let celdas = this.filas.get(fila);
    if (!celdas) this.filas.set(fila, (celdas = new Map()));
    celdas.set(col, { v, s, f });
  }

  combinar(fila: number, col: number, filaFin: number, colFin: number, s?: Estilo): void {
    for (let r = fila; r <= filaFin; r++) {
      for (let c = col; c <= colFin; c++) {
        if (r === fila && c === col) continue;
        this.poner(r, c, null, s);
      }
    }
    this.combinadas.push(`${celda(fila, col)}:${celda(filaFin, colFin)}`);
  }
}

export function letra(col: number): string {
  let out = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

export function celda(fila: number, col: number): string {
  return `${letra(col)}${fila}`;
}

/** Excel serial day of a calendar date. */
export function serial(anio: number, mes: number, dia: number, hora = 0, minuto = 0): number {
  return Date.UTC(anio, mes - 1, dia, hora, minuto) / 86_400_000 + 25_569;
}

const MAX_TEXTO = 32_767;

function xml(value: string): string {
  return value
    // Control characters and lone surrogates are not XML: one is enough for
    // Excel to declare the whole workbook damaged.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const CABECERA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const FUENTE = "Arial";

class Estilos {
  private readonly fuentes = [`<font><sz val="10"/><name val="${FUENTE}"/></font>`];
  private readonly fondos = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private readonly bordes = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  private readonly formatos: string[] = [];
  private readonly xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private readonly dxfs: string[] = [];
  private readonly conocidos = new Map<string, number>();

  private indice(lista: string[], valor: string): number {
    const i = lista.indexOf(valor);
    return i >= 0 ? i : lista.push(valor) - 1;
  }

  id(s: Estilo | undefined): number {
    if (!s) return 0;
    const clave = JSON.stringify(s);
    const previo = this.conocidos.get(clave);
    if (previo !== undefined) return previo;
    const fuente = this.indice(this.fuentes, `<font>${s.negrita ? "<b/>" : ""}${s.cursiva ? "<i/>" : ""}${s.subrayado ? "<u/>" : ""}<sz val="${s.tamano ?? 10}"/>${s.color ? `<color rgb="FF${s.color}"/>` : ""}<name val="${FUENTE}"/></font>`);
    const fondo = s.fondo ? this.indice(this.fondos, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fondo}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const lado = (n: string) => `<${n} style="thin"><color rgb="FF${s.borde}"/></${n}>`;
    const borde = s.borde ? this.indice(this.bordes, `<border>${["left", "right", "top", "bottom"].map(lado).join("")}<diagonal/></border>`) : 0;
    const formato = s.formato ? 164 + this.indice(this.formatos, s.formato) : 0;
    const alineacion = s.horizontal || s.vertical || s.ajustar
      ? `<alignment${s.horizontal ? ` horizontal="${s.horizontal}"` : ""}${s.vertical ? ` vertical="${s.vertical}"` : ""}${s.ajustar ? ' wrapText="1"' : ""}/>`
      : "";
    const id = this.xfs.push(
      `<xf numFmtId="${formato}" fontId="${fuente}" fillId="${fondo}" borderId="${borde}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${alineacion ? ` applyAlignment="1">${alineacion}</xf>` : "/>"}`,
    ) - 1;
    this.conocidos.set(clave, id);
    return id;
  }

  dxf(color: string, fondo: string): number {
    return this.indice(this.dxfs, `<dxf><font><b/><color rgb="FF${color}"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF${fondo}"/><bgColor rgb="FF${fondo}"/></patternFill></fill></dxf>`);
  }

  xml(): string {
    const lista = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join("")}</${tag}>`;
    return `${CABECERA}<styleSheet xmlns="${NS}">${
      this.formatos.length ? lista("numFmts", this.formatos.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`)) : ""
    }${lista("fonts", this.fuentes)}${lista("fills", this.fondos)}${lista("borders", this.bordes)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${lista("cellXfs", this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${lista("dxfs", this.dxfs)}<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;
  }
}

export type Libro = {
  titulo: string;
  hojas: Hoja[];
  /** Defined names, e.g. ["F_Plan", "Tablero!$C$5"]. */
  nombres: [string, string][];
  creado: Date;
};

export function escribirXlsx(libro: Libro): Buffer {
  const estilos = new Estilos();
  const textos: string[] = [];
  const indiceTextos = new Map<string, number>();
  let usos = 0;
  const texto = (v: string) => {
    usos += 1;
    const corto = v.length > MAX_TEXTO ? `${v.slice(0, MAX_TEXTO - 1)}…` : v;
    let i = indiceTextos.get(corto);
    if (i === undefined) {
      i = textos.push(`<si><t xml:space="preserve">${xml(corto)}</t></si>`) - 1;
      indiceTextos.set(corto, i);
    }
    return i;
  };

  const archivos: { name: string; xml: string }[] = [];
  const tipos: [string, string][] = [];
  const agregar = (name: string, tipo: string, contenido: string) => {
    archivos.push({ name, xml: CABECERA + contenido });
    tipos.push([`/${name}`, tipo]);
  };
  const SML = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  let nTabla = 0;
  let nGrafico = 0;
  let nDibujo = 0;

  libro.hojas.forEach((hoja, i) => {
    const n = i + 1;
    const rels: string[] = [];
    const rel = (tipo: string, destino: string) => {
      const id = `rId${rels.length + 1}`;
      rels.push(`<Relationship Id="${id}" Type="${NS_R}/${tipo}" Target="${destino}"/>`);
      return id;
    };

    let maxCol = 1;
    const numeros = [...new Set([...hoja.filas.keys(), ...hoja.altos.keys()])].sort((a, b) => a - b);
    const filas = numeros.map((r) => {
      const alto = hoja.altos.get(r);
      const celdas = [...(hoja.filas.get(r) ?? new Map<number, Celda>())].sort((a, b) => a[0] - b[0]);
      return `<row r="${r}"${alto ? ` ht="${alto}" customHeight="1"` : ""}>${celdas.map(([c, x]) => {
        maxCol = Math.max(maxCol, c);
        const base = `<c r="${celda(r, c)}" s="${estilos.id(x.s)}"`;
        if (x.f !== undefined) {
          const f = `<f>${xml(x.f)}</f>`;
          return typeof x.v === "number"
            ? `${base}>${f}<v>${x.v}</v></c>`
            : `${base} t="str">${f}<v>${xml(x.v ?? "")}</v></c>`;
        }
        if (x.v === null || x.v === "") return `${base}/>`;
        return typeof x.v === "number" ? `${base}><v>${x.v}</v></c>` : `${base} t="s"><v>${texto(x.v)}</v></c>`;
      }).join("")}</row>`;
    }).join("");

    const panel = hoja.congelar ? /^([A-Z]+)(\d+)$/.exec(hoja.congelar) : null;
    let vista = "";
    if (panel) {
      const cols = [...panel[1]!].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const fijas = Number(panel[2]) - 1;
      const zona = cols && fijas ? "bottomRight" : cols ? "topRight" : "bottomLeft";
      vista = `<pane${cols ? ` xSplit="${cols}"` : ""}${fijas ? ` ySplit="${fijas}"` : ""} topLeftCell="${hoja.congelar}" activePane="${zona}" state="frozen"/><selection pane="${zona}" activeCell="${hoja.congelar}" sqref="${hoja.congelar}"/>`;
    }

    const condicionales = hoja.condicionales.map((c, k) => {
      const regla = c.tipo === "igual"
        ? `<cfRule type="cellIs" dxfId="${estilos.dxf(c.color, c.fondo)}" priority="${k + 1}" operator="equal"><formula>${xml(`"${c.valor.replace(/"/g, '""')}"`)}</formula></cfRule>`
        : `<cfRule type="dataBar" priority="${k + 1}"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF${c.color}"/></dataBar></cfRule>`;
      return `<conditionalFormatting sqref="${c.ref}">${regla}</conditionalFormatting>`;
    }).join("");

    const listas = hoja.listas.length
      ? `<dataValidations count="${hoja.listas.length}">${hoja.listas.map((l) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Valor no válido" error="Elija un valor de la lista."${l.titulo ? ` promptTitle="${xml(l.titulo)}"` : ""}${l.ayuda ? ` prompt="${xml(l.ayuda)}"` : ""} sqref="${l.ref}"><formula1>${xml(l.formula)}</formula1></dataValidation>`).join("")}</dataValidations>`
      : "";

    let dibujo = "";
    if (hoja.graficos.length) {
      nDibujo += 1;
      const relsDibujo: string[] = [];
      const anclas = hoja.graficos.map((g, k) => {
        nGrafico += 1;
        agregar(`xl/charts/chart${nGrafico}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml", grafico(g));
        relsDibujo.push(`<Relationship Id="rId${k + 1}" Type="${NS_R}/chart" Target="../charts/chart${nGrafico}.xml"/>`);
        const punto = (tag: string, p: { col: number; fila: number }) => `<xdr:${tag}><xdr:col>${p.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.fila}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
        return `<xdr:twoCellAnchor>${punto("from", g.desde)}${punto("to", g.hasta)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${k + 2}" name="Gráfico ${k + 1}" descr="${xml(g.titulo)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${k + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
      }).join("");
      agregar(`xl/drawings/drawing${nDibujo}.xml`, "application/vnd.openxmlformats-officedocument.drawing+xml", `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}">${anclas}</xdr:wsDr>`);
      archivos.push({ name: `xl/drawings/_rels/drawing${nDibujo}.xml.rels`, xml: `${CABECERA}<Relationships xmlns="${NS_REL}">${relsDibujo.join("")}</Relationships>` });
      dibujo = `<drawing r:id="${rel("drawing", `../drawings/drawing${nDibujo}.xml`)}"/>`;
    }

    let tabla = "";
    if (hoja.tabla) {
      nTabla += 1;
      const t = hoja.tabla;
      agregar(`xl/tables/table${nTabla}.xml`, `${SML}.table+xml`, `<table xmlns="${NS}" id="${nTabla}" name="${t.nombre}" displayName="${t.nombre}" ref="${t.ref}" totalsRowShown="0"><autoFilter ref="${t.ref}"/><tableColumns count="${t.columnas.length}">${t.columnas.map((c, k) => `<tableColumn id="${k + 1}" name="${xml(c)}"/>`).join("")}</tableColumns><tableStyleInfo name="TableStyleLight1" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`);
      tabla = `<tableParts count="1"><tablePart r:id="${rel("table", `../tables/table${nTabla}.xml`)}"/></tableParts>`;
    }

    const cols = [...hoja.anchos].sort((a, b) => a[0] - b[0]).map(([c, w]) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`).join("");
    agregar(
      `xl/worksheets/sheet${n}.xml`,
      `${SML}.worksheet+xml`,
      `<worksheet xmlns="${NS}" xmlns:r="${NS_R}"><sheetPr>${hoja.color ? `<tabColor rgb="FF${hoja.color}"/>` : ""}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${celda(numeros.at(-1) ?? 1, maxCol)}"/><sheetViews><sheetView${hoja.cuadricula ? "" : ' showGridLines="0"'}${i === 0 ? ' tabSelected="1"' : ""} zoomScale="${hoja.zoom}" zoomScaleNormal="${hoja.zoom}" workbookViewId="0">${vista}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${filas}</sheetData>${hoja.combinadas.length ? `<mergeCells count="${hoja.combinadas.length}">${hoja.combinadas.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}${condicionales}${listas}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>${dibujo}${tabla}</worksheet>`,
    );
    if (rels.length) archivos.push({ name: `xl/worksheets/_rels/sheet${n}.xml.rels`, xml: `${CABECERA}<Relationships xmlns="${NS_REL}">${rels.join("")}</Relationships>` });
  });

  agregar("xl/sharedStrings.xml", `${SML}.sharedStrings+xml`, `<sst xmlns="${NS}" count="${usos}" uniqueCount="${textos.length}">${textos.join("")}</sst>`);
  archivos.push({ name: "xl/styles.xml", xml: estilos.xml() });
  tipos.push(["/xl/styles.xml", `${SML}.styles+xml`]);
  agregar(
    "xl/workbook.xml",
    `${SML}.sheet.main+xml`,
    `<workbook xmlns="${NS}" xmlns:r="${NS_R}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000" tabRatio="850" activeTab="0"/></bookViews><sheets>${libro.hojas.map((h, i) => `<sheet name="${xml(h.nombre)}" sheetId="${i + 1}"${h.oculta ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${libro.nombres.length ? `<definedNames>${[...libro.nombres].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `<definedName name="${k}">${xml(v)}</definedName>`).join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  const total = libro.hojas.length;
  archivos.push({
    name: "xl/_rels/workbook.xml.rels",
    xml: `${CABECERA}<Relationships xmlns="${NS_REL}">${libro.hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${total + 1}" Type="${NS_R}/styles" Target="styles.xml"/><Relationship Id="rId${total + 2}" Type="${NS_R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  });
  agregar("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml", `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(libro.titulo)}</dc:title><dc:creator>SIGTAR</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${libro.creado.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  archivos.push({ name: "_rels/.rels", xml: `${CABECERA}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` });

  const contenido = `${CABECERA}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${tipos.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join("")}</Types>`;
  return createZip(
    [{ name: "[Content_Types].xml", xml: contenido }, ...archivos].map((a) => ({ name: a.name, data: Buffer.from(a.xml, "utf8"), modifiedAt: libro.creado })),
    { compress: true },
  );
}

function grafico(g: Grafico): string {
  const letraEje = (tamano: number, color: string, negrita = false) => `<a:defRPr sz="${tamano}" b="${negrita ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${FUENTE}"/></a:defRPr>`;
  const textoEje = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${letraEje(900, "475569")}</a:pPr><a:endParaRPr lang="es-EC"/></a:p></c:txPr>`;
  const cats = g.categorias.valores;
  const series = g.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${xml(s.nombre)}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:cat><c:strRef><c:f>${xml(g.categorias.ref)}</c:f><c:strCache><c:ptCount val="${cats.length}"/>${cats.map((v, k) => `<c:pt idx="${k}"><c:v>${xml(String(v ?? ""))}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${xml(s.ref)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.valores.length}"/>${s.valores.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join("")}</c:numCache></c:numRef></c:val></c:ser>`).join("");
  return `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${letraEje(1100, "0F172A", true)}</a:pPr><a:r><a:rPr lang="es-EC" sz="1100" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill><a:latin typeface="${FUENTE}"/></a:rPr><a:t>${xml(g.titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="${g.horizontal ? "bar" : "col"}"/><c:grouping val="stacked"/><c:varyColors val="0"/>${series}<c:gapWidth val="55"/><c:overlap val="100"/><c:axId val="111111111"/><c:axId val="222222222"/></c:barChart><c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${g.horizontal ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${g.horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln></c:spPr>${textoEje}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx><c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${g.horizontal ? "b" : "l"}"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${textoEje}<c:crossAx val="111111111"/><c:crosses val="${g.horizontal ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/>${textoEje}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}
