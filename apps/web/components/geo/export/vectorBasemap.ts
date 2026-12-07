// Redraws a MapLibre basemap ("Claro", "Oscuro") as SVG for the PDF export, so
// the background prints as vectors instead of a picture of the WebGL canvas.
//
// MapLibre already knows what it drew: queryRenderedFeatures returns every
// rendered feature with its paint and layout values evaluated for the current
// zoom and feature (feature_index.ts). Fills and lines are drawn layer by layer
// in style order, clipped to their tile as MapLibre does, so the buffer that
// vector tiles repeat at their edges is not painted twice. Text labels are the
// ones MapLibre placed (the same collision result as on screen); icons are left
// out. Coordinates go through the Leaflet map, so the SVG lines up with the
// overlay panes of the same container.
import type { Map as LeafletMap } from "leaflet";
import type { Map as MaplibreMap, MapGeoJSONFeature } from "maplibre-gl";

type Pt = [number, number];
type Values = Record<string, unknown>;

/** Query results keep the canonical tile they came from in _z/_x/_y. */
type TiledFeature = MapGeoJSONFeature;

/** The MapLibre map of a Leaflet map's basemap, if it has one. */
export function maplibreOf(map: LeafletMap): MaplibreMap | null {
  let found: MaplibreMap | null = null;
  map.eachLayer((layer) => {
    const get = (layer as unknown as { getMaplibreMap?: () => MaplibreMap }).getMaplibreMap;
    if (!found && typeof get === "function") found = get.call(layer);
  });
  return found;
}

function whenIdle(gl: MaplibreMap, timeoutMs: number): Promise<void> {
  if (gl.loaded() && gl.areTilesLoaded()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    gl.once("idle", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

// ── values ──────────────────────────────────────────────────────────────────

interface Rgba { hex: string; alpha: number }

function colorOf(value: unknown): Rgba | null {
  if (!value || typeof value !== "object" || !("rgb" in value)) return null;
  const [r, g, b, a] = (value as { rgb: [number, number, number, number] }).rgb;
  const channel = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0");
  return { hex: `#${channel(r)}${channel(g)}${channel(b)}`, alpha: Math.max(0, Math.min(1, a)) };
}

function numberOf(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && "toString" in value) return String(value);
  return "";
}

const n1 = (n: number) => String(Math.round(n * 10) / 10);
const n3 = (n: number) => String(Math.round(n * 1000) / 1000);

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

// ── geometry ────────────────────────────────────────────────────────────────

function tileBounds(z: number, x: number, y: number): { west: number; east: number; north: number; south: number } {
  const n = 2 ** z;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: lat(y), south: lat(y + 1) };
}

function ringPath(ring: number[][], project: (c: number[]) => Pt, close: boolean): string {
  let d = "";
  ring.forEach((c, i) => {
    const [x, y] = project(c);
    d += `${i === 0 ? "M" : "L"}${n1(x)} ${n1(y)}`;
  });
  return close && d ? `${d}Z` : d;
}

/** Path data for any geometry; polygons as closed rings (also when a line layer draws their outline). */
function pathData(geometry: GeoJSON.Geometry, project: (c: number[]) => Pt): string {
  switch (geometry.type) {
    case "LineString": return ringPath(geometry.coordinates, project, false);
    case "MultiLineString": return geometry.coordinates.map((l) => ringPath(l, project, false)).join("");
    case "Polygon": return geometry.coordinates.map((r) => ringPath(r, project, true)).join("");
    case "MultiPolygon": return geometry.coordinates.flatMap((p) => p.map((r) => ringPath(r, project, true))).join("");
    default: return "";
  }
}

function lineParts(geometry: GeoJSON.Geometry): number[][][] {
  switch (geometry.type) {
    case "LineString": return [geometry.coordinates];
    case "MultiLineString": return geometry.coordinates;
    case "Polygon": return geometry.coordinates;
    case "MultiPolygon": return geometry.coordinates.flat();
    default: return [];
  }
}

function pointsOf(geometry: GeoJSON.Geometry): number[][] {
  if (geometry.type === "Point") return [geometry.coordinates];
  if (geometry.type === "MultiPoint") return geometry.coordinates;
  return [];
}

// ── text ────────────────────────────────────────────────────────────────────

function fontAttributes(fonts: unknown): string {
  const name = Array.isArray(fonts) && typeof fonts[0] === "string" ? fonts[0] : "Noto Sans Regular";
  const weight = /bold|black|heavy/i.test(name) ? 700 : /medium|semibold/i.test(name) ? 600 : 400;
  const italic = /italic|oblique/i.test(name);
  const family = name.replace(/\s+(Regular|Bold|Italic|Medium|Semibold|SemiBold|Light|Black|Heavy|Oblique)\b/gi, "").trim() || "Noto Sans";
  return `font-family="${escapeXml(family)}, 'Noto Sans', 'DejaVu Sans', Arial, sans-serif" font-weight="${weight}"${italic ? ' font-style="italic"' : ""}`;
}

function transformText(text: string, transform: unknown): string {
  if (transform === "uppercase") return text.toLocaleUpperCase("es");
  if (transform === "lowercase") return text.toLocaleLowerCase("es");
  return text;
}

/** Greedy word wrap at `maxWidth` ems, with an average glyph width of 0.55 em. */
function wrap(text: string, maxWidthEm: number, letterSpacingEm: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && next.length * (0.55 + letterSpacingEm) > maxWidthEm) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

// ── rendering ───────────────────────────────────────────────────────────────

/**
 * SVG markup of the MapLibre basemap of `leaflet`, sized to its container, or
 * null when the basemap is not a MapLibre one (raster tiles print as they are).
 */
export async function renderVectorBasemap(leaflet: LeafletMap, idPrefix: string): Promise<string | null> {
  const gl = maplibreOf(leaflet);
  if (!gl) return null;
  await whenIdle(gl, 8000);

  const size = leaflet.getSize();
  const width = size.x;
  const height = size.y;
  const project = (c: number[]): Pt => {
    const p = leaflet.latLngToContainerPoint([c[1], c[0]]);
    return [p.x, p.y];
  };

  const styleLayers = gl.getStyle().layers ?? [];
  const order = new Map(styleLayers.map((layer, index) => [layer.id, index]));
  const byLayer = new Map<string, TiledFeature[]>();
  for (const feature of gl.queryRenderedFeatures() as TiledFeature[]) {
    const id = feature.layer?.id;
    if (!id || !order.has(id)) continue;
    const list = byLayer.get(id);
    if (list) list.push(feature);
    else byLayer.set(id, [feature]);
  }

  const defs: string[] = [];
  const clips = new Map<string, string>();
  const clipFor = (f: TiledFeature): string | null => {
    if (f._z === undefined || f._x === undefined || f._y === undefined) return null;
    const key = `${f._z}-${f._x}-${f._y}`;
    let id = clips.get(key);
    if (!id) {
      id = `${idPrefix}-t${clips.size}`;
      clips.set(key, id);
      const b = tileBounds(f._z, f._x, f._y);
      const [x0, y0] = project([b.west, b.north]);
      const [x1, y1] = project([b.east, b.south]);
      // A quarter pixel of overlap hides hairline seams between tiles in PDF viewers.
      defs.push(`<clipPath id="${id}"><rect x="${n1(x0 - 0.25)}" y="${n1(y0 - 0.25)}" width="${n1(x1 - x0 + 0.5)}" height="${n1(y1 - y0 + 0.5)}"/></clipPath>`);
    }
    return id;
  };

  const body: string[] = [];
  const seenLabels = new Set<string>();
  let labelPathCount = 0;

  for (const layer of styleLayers) {
    if (layer.type === "background") {
      const styleLayer = gl.getLayer(layer.id) as unknown as { paint?: { get?: (k: string) => unknown }; visibility?: string } | undefined;
      if ((layer.layout as Values | undefined)?.visibility === "none") continue;
      const color = colorOf(styleLayer?.paint?.get?.("background-color"));
      const opacity = numberOf(styleLayer?.paint?.get?.("background-opacity"), 1);
      if (color) body.push(`<rect width="${width}" height="${height}" fill="${color.hex}" fill-opacity="${n3(color.alpha * opacity)}"/>`);
      continue;
    }
    const features = byLayer.get(layer.id);
    if (!features?.length) continue;

    if (layer.type === "fill" || layer.type === "fill-extrusion" || layer.type === "line") {
      // group: clip → style key → path data
      const groups = new Map<string, Map<string, string[]>>();
      for (const f of features) {
        const paint = (f.layer.paint ?? {}) as Values;
        const layout = (f.layer.layout ?? {}) as Values;
        let attrs: string;
        if (layer.type === "line") {
          const color = colorOf(paint["line-color"]) ?? { hex: "#000000", alpha: 1 };
          const opacity = color.alpha * numberOf(paint["line-opacity"], 1);
          const lineWidth = numberOf(paint["line-width"], 1);
          if (opacity <= 0 || lineWidth <= 0) continue;
          const dash = Array.isArray(paint["line-dasharray"]) && (paint["line-dasharray"] as unknown[]).every((v) => typeof v === "number")
            ? (paint["line-dasharray"] as number[]).map((v) => n1(v * lineWidth)).join(" ") : "";
          const cap = typeof layout["line-cap"] === "string" ? layout["line-cap"] : "butt";
          const join = typeof layout["line-join"] === "string" ? layout["line-join"] : "miter";
          attrs = `fill="none" stroke="${color.hex}" stroke-opacity="${n3(opacity)}" stroke-width="${n1(lineWidth)}" stroke-linecap="${cap}" stroke-linejoin="${join === "fakeround" ? "round" : join}"${dash ? ` stroke-dasharray="${dash}"` : ""}`;
        } else {
          const prefix = layer.type === "fill" ? "fill" : "fill-extrusion";
          const color = colorOf(paint[`${prefix}-color`]) ?? { hex: "#000000", alpha: 1 };
          const opacity = color.alpha * numberOf(paint[`${prefix}-opacity`], 1);
          if (opacity <= 0) continue;
          const outline = layer.type === "fill" && paint["fill-antialias"] !== false ? colorOf(paint["fill-outline-color"]) : null;
          attrs = `fill="${color.hex}" fill-opacity="${n3(opacity)}" fill-rule="evenodd"` +
            (outline ? ` stroke="${outline.hex}" stroke-opacity="${n3(outline.alpha * numberOf(paint["fill-opacity"], 1))}" stroke-width="1"` : "");
        }
        const d = pathData(f.geometry, project);
        if (!d) continue;
        const clip = clipFor(f) ?? "";
        let byStyle = groups.get(clip);
        if (!byStyle) groups.set(clip, (byStyle = new Map()));
        const paths = byStyle.get(attrs);
        if (paths) paths.push(d);
        else byStyle.set(attrs, [d]);
      }
      groups.forEach((byStyle, clip) => {
        const inner = Array.from(byStyle, ([attrs, paths]) => `<path ${attrs} d="${paths.join("")}"/>`).join("");
        body.push(clip ? `<g clip-path="url(#${clip})">${inner}</g>` : `<g>${inner}</g>`);
      });
      continue;
    }

    if (layer.type === "symbol") {
      for (const f of features) {
        const paint = (f.layer.paint ?? {}) as Values;
        const layout = (f.layer.layout ?? {}) as Values;
        const raw = transformText(textOf(layout["text-field"]).trim(), layout["text-transform"]);
        if (!raw) continue;
        const color = colorOf(paint["text-color"]) ?? { hex: "#000000", alpha: 1 };
        const opacity = color.alpha * numberOf(paint["text-opacity"], 1);
        if (opacity <= 0) continue;
        const size = numberOf(layout["text-size"], 16);
        const halo = colorOf(paint["text-halo-color"]);
        const haloWidth = numberOf(paint["text-halo-width"], 0);
        const spacing = numberOf(layout["text-letter-spacing"], 0);
        const haloAttrs = halo && halo.alpha > 0 && haloWidth > 0
          ? ` stroke="${halo.hex}" stroke-opacity="${n3(halo.alpha)}" stroke-width="${n1(haloWidth * 2)}" stroke-linejoin="round" paint-order="stroke fill"` : "";
        const common = `${fontAttributes(layout["text-font"])} font-size="${n1(size)}" fill="${color.hex}" fill-opacity="${n3(opacity)}"${haloAttrs}${spacing ? ` letter-spacing="${n1(spacing * size)}"` : ""}`;
        const placement = layout["symbol-placement"];

        if (placement === "line" || placement === "line-center") {
          // the longest part, read left to right, labelled at its middle
          let best: Pt[] = [];
          let bestLength = 0;
          for (const part of lineParts(f.geometry)) {
            const pts = part.map(project);
            let length = 0;
            for (let i = 1; i < pts.length; i += 1) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
            if (length > bestLength) { best = pts; bestLength = length; }
          }
          if (bestLength < raw.length * size * (0.55 + spacing)) continue;
          if (best[0][0] > best[best.length - 1][0]) best = best.reverse();
          const mid = best[Math.floor(best.length / 2)];
          const key = `${raw}|${Math.round(mid[0] / 40)}|${Math.round(mid[1] / 40)}`;
          if (seenLabels.has(key)) continue;
          seenLabels.add(key);
          const pathId = `${idPrefix}-l${labelPathCount++}`;
          defs.push(`<path id="${pathId}" d="${best.map(([x, y], i) => `${i ? "L" : "M"}${n1(x)} ${n1(y)}`).join("")}"/>`);
          body.push(`<text ${common} dominant-baseline="central"><textPath href="#${pathId}" startOffset="50%" text-anchor="middle">${escapeXml(raw)}</textPath></text>`);
          continue;
        }

        const anchor = typeof layout["text-anchor"] === "string" ? layout["text-anchor"] : "center";
        const offset = Array.isArray(layout["text-offset"]) ? (layout["text-offset"] as number[]) : [0, 0];
        const lineHeight = numberOf(layout["text-line-height"], 1.2) * size;
        const lines = wrap(raw, numberOf(layout["text-max-width"], 10), spacing);
        const total = lines.length * lineHeight;
        const textAnchor = anchor.includes("left") ? "start" : anchor.includes("right") ? "end" : "middle";
        for (const point of pointsOf(f.geometry)) {
          const [px, py] = project(point);
          const x = px + numberOf(offset[0], 0) * size;
          const y = py + numberOf(offset[1], 0) * size;
          const key = `${raw}|${Math.round(x / 40)}|${Math.round(y / 40)}`;
          if (seenLabels.has(key)) continue;
          seenLabels.add(key);
          const top = anchor.startsWith("top") ? y : anchor.startsWith("bottom") ? y - total : y - total / 2;
          const tspans = lines.map((line, i) => `<tspan x="${n1(x)}" y="${n1(top + i * lineHeight + lineHeight * 0.72)}">${escapeXml(line)}</tspan>`).join("");
          body.push(`<text ${common} text-anchor="${textAnchor}">${tspans}</text>`);
        }
      }
      continue;
    }

    if (layer.type === "circle") {
      for (const f of features) {
        const paint = (f.layer.paint ?? {}) as Values;
        const color = colorOf(paint["circle-color"]) ?? { hex: "#000000", alpha: 1 };
        const radius = numberOf(paint["circle-radius"], 5);
        const opacity = color.alpha * numberOf(paint["circle-opacity"], 1);
        const stroke = colorOf(paint["circle-stroke-color"]);
        const strokeWidth = numberOf(paint["circle-stroke-width"], 0);
        for (const point of pointsOf(f.geometry)) {
          const [x, y] = project(point);
          body.push(`<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(radius)}" fill="${color.hex}" fill-opacity="${n3(opacity)}"` +
            (stroke && strokeWidth > 0 ? ` stroke="${stroke.hex}" stroke-width="${n1(strokeWidth)}"` : "") + "/>");
        }
      }
    }
    // raster, hillshade and heatmap layers have no vector form and are left out
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" data-export-basemap="vector" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `style="position:absolute;left:0;top:0;width:${width}px;height:${height}px;z-index:0;pointer-events:none;overflow:hidden">` +
    `<defs>${defs.join("")}</defs>${body.join("")}</svg>`;
}
