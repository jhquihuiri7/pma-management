// Lets the PDF export find the Leaflet map behind a map element in the sheet.
// Leaflet keeps no link from its container to the map, and the "current view"
// preview is a DOM copy of the editor map, so the copy is linked to the
// container it was taken from.
import type { Map as LeafletMap } from "leaflet";

const leafletMaps = new WeakMap<Element, LeafletMap>();
const snapshotSources = new WeakMap<Element, Element>();

export function registerLeafletMap(container: Element, map: LeafletMap): void {
  leafletMaps.set(container, map);
}

export function unregisterLeafletMap(container: Element): void {
  leafletMaps.delete(container);
}

/** `copy` is a cloneNode of the map container `source`. */
export function registerSnapshotSource(copy: Element, source: Element): void {
  snapshotSources.set(copy, source);
}

/** The live map drawn in `container`, or in the container it is a copy of. */
export function leafletMapFor(container: Element | null | undefined): LeafletMap | null {
  if (!container) return null;
  const own = leafletMaps.get(container);
  if (own) return own;
  const source = snapshotSources.get(container);
  return source ? leafletMaps.get(source) ?? null : null;
}
