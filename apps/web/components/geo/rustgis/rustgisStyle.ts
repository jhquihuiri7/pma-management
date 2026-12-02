/**
 * The geoportal's layer style as RustGIS draws it: a single symbol and labels.
 * Same rules as `symbolFor` / `labelsFor` in apps/api/src/modules/geo/rustgisProject.ts,
 * which styles the layers of a map opened in the Workspace; a layer added from the
 * catalog must look the same. Change both together.
 */

type Json = Record<string, unknown>;

/** The fields of the geoportal's LayerStyle that RustGIS uses. */
export interface LayerStyleLike {
  color?: unknown;
  opacity?: unknown;
  strokeWidth?: unknown;
  size?: unknown;
  labels?: unknown;
  labelField?: unknown;
}

/** The geoportal's geometry type → RustGIS's dataset geometry type. */
export const RUSTGIS_GEOMETRY: Record<string, string> = { Point: "Point", LineString: "Polyline", Polygon: "Polygon" };

function rgb(color: unknown, fallback: [number, number, number]): [number, number, number] {
  if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) {
    return [0, 2, 4].map((i) => parseInt(color.slice(1 + i, 3 + i), 16)) as [number, number, number];
  }
  return fallback;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

/** RustGIS `Symbol` for the geoportal's LayerStyle (single symbol). Polygons stay see-through. */
export function symbolFor(style: LayerStyleLike | null | undefined, geometryType: string): Json {
  const [r, g, b] = rgb(style?.color, [0x3f, 0x7c, 0x5f]);
  const opacity = num(style?.opacity, 0.7, 0, 1);
  const width = num(style?.strokeWidth, 1.5, 0, 20);
  const size = num(style?.size, 6, 0, 100);
  const darker = [r, g, b].map((c) => Math.round(c * 0.6));
  if (geometryType === "Point") {
    return {
      fill: [r, g, b, Math.round(255 * Math.max(opacity, 0.5))],
      stroke: [255, 255, 255, 255],
      stroke_width: Math.min(width, 2),
      size: Math.max(3, Math.min(40, size * 1.5)),
      marker: "Circle",
    };
  }
  if (geometryType === "LineString") {
    return { fill: [r, g, b, 255], stroke: [r, g, b, 255], stroke_width: Math.max(0.5, width), size: 0, marker: "Circle" };
  }
  return {
    fill: [r, g, b, Math.round(255 * opacity * 0.6)],
    stroke: [...darker, 255],
    stroke_width: Math.max(0.3, width),
    size: 0,
    marker: "Circle",
  };
}

export function labelsFor(style: LayerStyleLike | null | undefined): Json {
  const field = typeof style?.labelField === "string" ? style.labelField : "";
  return { enabled: style?.labels === true && field.length > 0, field, size: 9, color: [0, 0, 0, 255], halo: true, bold: false };
}
