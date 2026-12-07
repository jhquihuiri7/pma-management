import { toPng } from "html-to-image";

import { leafletMapFor } from "@/components/geo/gis/exportRegistry";

import type { Format, Orientation } from "./types";
import { renderVectorBasemap } from "./vectorBasemap";

export interface PdfExportOptions {
  format: Format;
  orientation: Orientation;
  title: string;
}

const PAPER_MM: Record<Format, readonly [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
};

function pageDimensions(format: Format, orientation: Orientation): readonly [number, number] {
  const [width, height] = PAPER_MM[format];
  return orientation === "h" ? [height, width] : [width, height];
}

function copyDocumentStyles(): string {
  return Array.from(document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>("style, link[rel='stylesheet']"))
    .map((node) => node.outerHTML)
    .join("\n");
}

let exportCount = 0;

/**
 * Map labels draw their halo with a blurred text-shadow, which Chrome turns
 * into a bitmap when printing. A text outline painted under the fill looks the
 * same and stays vector.
 */
function vectorLabelHalos(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".map-label > div").forEach((label) => {
    const shadow = label.style.textShadow;
    if (!shadow || shadow === "none") return;
    // Serialised as "rgb(…) 0px 0px 3px, …": the colour, then x, y and blur of the first shadow.
    const color = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(shadow)?.[1];
    const blur = Array.from(shadow.matchAll(/(-?[\d.]+)px/g), (match) => Number(match[1]))[2];
    label.style.textShadow = "none";
    if (!color || !Number.isFinite(blur) || blur <= 0) return;
    label.style.setProperty("-webkit-text-stroke", `${Math.round(blur * 1.5 * 10) / 10}px ${color}`);
    label.style.setProperty("paint-order", "stroke fill");
  });
}

/**
 * Prints the map as the vectors it already is: overlays are Leaflet SVG, markers
 * are inline SVG and labels are HTML text. Only the MapLibre basemap lives in a
 * WebGL canvas, which a copy cannot carry; it is redrawn as SVG from the live
 * map. Raster basemaps and orthophotos print as their tile images. Returns false
 * when the map can't be printed this way, so the caller takes a picture instead.
 */
async function printMapAsVectors(mapNode: HTMLElement, clonedMap: HTMLElement): Promise<boolean> {
  const source = mapNode.querySelector<HTMLElement>(".leaflet-container");
  const target = clonedMap.querySelector<HTMLElement>(".leaflet-container");
  const leaflet = leafletMapFor(source);
  if (!source || !target || !leaflet) return false;
  if (source.querySelector("canvas:not(.maplibregl-canvas)")) return false;
  // The "current view" copy keeps the size the editor map had when it was taken.
  const size = leaflet.getSize();
  if (Math.abs(size.x - source.offsetWidth) > 1 || Math.abs(size.y - source.offsetHeight) > 1) return false;

  const basemap = await renderVectorBasemap(leaflet, `vb${++exportCount}`);
  if (basemap === null && source.querySelector("canvas")) return false;
  // The preview may hold a basemap drawn earlier; print the one just drawn.
  target.querySelectorAll("canvas, [data-export-basemap]").forEach((node) => node.remove());
  if (basemap) target.insertAdjacentHTML("afterbegin", basemap);
  clonedMap.querySelectorAll("[data-export-fallback]").forEach((node) => node.remove());
  vectorLabelHalos(target);
  return true;
}

async function rasterizeMap(mapNode: HTMLElement, clonedMap: HTMLElement): Promise<void> {
  try {
    const dataUrl = await toPng(mapNode, {
      cacheBust: true,
      backgroundColor: "#e8edf1",
      pixelRatio: 2,
    });
    const image = document.createElement("img");
    image.src = dataUrl;
    image.alt = "Mapa cartográfico";
    image.style.cssText = "display:block;width:100%;height:100%;object-fit:cover";
    clonedMap.replaceChildren(image);
  } catch {
    // External Leaflet tiles may not expose CORS headers. In that case the
    // cloned Leaflet DOM stays in place so the browser can still print its
    // cached tile images instead of substituting unrelated cartography.
  }
}

async function prepareInteractiveMaps(source: HTMLElement, clone: HTMLElement): Promise<void> {
  const sourceMaps = Array.from(source.querySelectorAll<HTMLElement>("[data-export-map]"));
  const clonedMaps = Array.from(clone.querySelectorAll<HTMLElement>("[data-export-map]"));

  await Promise.all(sourceMaps.map(async (mapNode, index) => {
    const clonedMap = clonedMaps[index];
    if (!clonedMap || mapNode.dataset.exportMap === "image") return;
    try {
      if (await printMapAsVectors(mapNode, clonedMap)) return;
    } catch (error) {
      console.warn("[geo-export] el mapa no se pudo imprimir como vectores; se usa una imagen", error);
    }
    await rasterizeMap(mapNode, clonedMap);
  }));
}

async function waitForPrintAssets(printWindow: Window): Promise<void> {
  const stylesheets = Array.from(printWindow.document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  const stylesReady = Promise.all(stylesheets.map((link) => {
    if (link.sheet) return Promise.resolve();
    return new Promise<void>((resolve) => {
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener("error", () => resolve(), { once: true });
    });
  }));
  await Promise.race([
    stylesReady,
    new Promise<void>((resolve) => window.setTimeout(resolve, 3000)),
  ]);
  await printWindow.document.fonts?.ready;
  const images = Array.from(printWindow.document.images);
  await Promise.all(images.map((image) => Promise.race([
    (async () => {
      if (!image.complete) {
        await new Promise<void>((resolve) => {
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => resolve(), { once: true });
        });
      }
      if (typeof image.decode === "function") {
        await image.decode().catch(() => undefined);
      }
    })(),
    new Promise<void>((resolve) => window.setTimeout(resolve, 5000)),
  ])));
}

/**
 * Prints the exact sheet DOM. The popup is opened before the first await so a
 * user click always counts as the browser activation that authorises it.
 */
export async function exportMapPdf(sheet: HTMLElement, options: PdfExportOptions): Promise<void> {
  const printWindow = window.open("", "_blank", "width=1200,height=800");
  if (!printWindow) {
    throw new Error("El navegador bloqueó la ventana de impresión. Habilita las ventanas emergentes e inténtalo de nuevo.");
  }

  printWindow.document.write(
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>Preparando PDF…</title></head>" +
    "<body style=\"margin:0;display:grid;min-height:100vh;place-items:center;font:14px system-ui;color:#475569\">" +
    "Preparando la carta cartográfica…</body></html>",
  );
  printWindow.document.close();

  try {
    const clone = sheet.cloneNode(true) as HTMLElement;
    clone.style.transform = "none";
    clone.style.transformOrigin = "top left";
    clone.style.boxShadow = "none";
    clone.style.margin = "0";
    clone.style.outline = "none";
    clone.removeAttribute("aria-label");
    clone.querySelectorAll<HTMLElement>("[data-editor-chrome]").forEach((node) => node.remove());
    await prepareInteractiveMaps(sheet, clone);

    const [width, height] = pageDimensions(options.format, options.orientation);
    const styles = copyDocumentStyles();
    const baseHref = document.baseURI.replace(/"/g, "&quot;");
    const title = options.title.replace(/[<>&"]/g, (character) => ({
      "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;",
    })[character] ?? character);

    printWindow.document.open();
    printWindow.document.write(`<!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <base href="${baseHref}" />
          <title>${title}</title>
          ${styles}
          <style>
            @page { size: ${width}mm ${height}mm; margin: 0; }
            html, body { width: ${width}mm; height: ${height}mm; margin: 0; padding: 0; background: #fff; }
            body { overflow: hidden; font-family: Inter, ui-sans-serif, system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            [data-export-sheet] { transform: none !important; box-shadow: none !important; }
            /* Leaflet blends tiles with plus-lighter, which PDF lacks: Chrome would rasterise the whole map around it. */
            .leaflet-container img.leaflet-tile { mix-blend-mode: normal !important; }
          </style>
        </head>
        <body>${clone.outerHTML}</body>
      </html>`);
    printWindow.document.close();
    await waitForPrintAssets(printWindow);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 700));
    printWindow.focus();
    printWindow.print();
  } catch (error) {
    printWindow.document.body.innerHTML =
      '<main style="padding:32px;font:14px system-ui;color:#b91c1c">No se pudo preparar la carta para imprimir.</main>';
    throw error;
  }
}
