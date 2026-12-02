"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import { OPENFREEMAP_STYLES } from "@/lib/basemaps";
import { RAMPA_AZUL } from "@/lib/observatorio";

interface Feature { code: string; name: string; geometry: GeoJSON.Geometry }
interface Punto { codigo: string; nombre: string; lat: number; lon: number; valor: number | null; texto: string }

/**
 * Coropleta de los tres cantones (límites DPA del INEC) más puntos para
 * estaciones, puertos o islas. Rampa secuencial de un solo tono, en 5 clases
 * por cuantiles; los cantones sin dato quedan en gris claro.
 */
export function MapaCantones({ valores, puntos = [], formato }: {
  valores: Record<string, number | null>;
  puntos?: Punto[];
  formato: (v: number | null) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapa = useRef<import("maplibre-gl").Map | null>(null);
  const [features, setFeatures] = useState<Feature[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    fetch("/api/geo/territories?level=cantons&province=20")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("No se pudieron cargar los límites cantonales"))))
      .then((j) => setFeatures(j.features))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (!vivo || !ref.current || mapa.current) return;
      const m = new maplibregl.Map({
        container: ref.current,
        style: OPENFREEMAP_STYLES.light,
        center: [-90.4, -0.7],
        zoom: 7.2,
        attributionControl: { compact: true },
      });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      m.on("load", () => vivo && setListo(true));
      mapa.current = m;
    })();
    return () => {
      vivo = false;
      mapa.current?.remove();
      mapa.current = null;
    };
  }, []);

  const conDato = Object.values(valores).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const cortes = conDato.length > 1
    ? [0.2, 0.4, 0.6, 0.8].map((q) => conDato[Math.min(conDato.length - 1, Math.floor(q * conDato.length))])
    : [];
  const color = (v: number | null) => {
    if (v === null || v === undefined) return "#e5e7eb";
    if (!cortes.length) return RAMPA_AZUL[2];
    const i = cortes.filter((c) => v >= c).length;
    return RAMPA_AZUL[Math.min(i, RAMPA_AZUL.length - 1)];
  };

  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo || !features) return;
    const geo: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: features.map((f) => ({
        type: "Feature", geometry: f.geometry,
        properties: { code: f.code, name: f.name, color: color(valores[f.code] ?? null), texto: formato(valores[f.code] ?? null) },
      })),
    };
    const pts: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: puntos.map((p) => ({
        type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: { name: p.nombre, color: color(p.valor), texto: p.texto },
      })),
    };
    const src = m.getSource("cantones") as import("maplibre-gl").GeoJSONSource | undefined;
    if (src) {
      src.setData(geo);
      (m.getSource("puntos") as import("maplibre-gl").GeoJSONSource).setData(pts);
      return;
    }
    m.addSource("cantones", { type: "geojson", data: geo });
    m.addSource("puntos", { type: "geojson", data: pts });
    m.addLayer({ id: "cantones-fill", type: "fill", source: "cantones", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.8 } });
    m.addLayer({ id: "cantones-borde", type: "line", source: "cantones", paint: { "line-color": "#ffffff", "line-width": 2 } });
    m.addLayer({
      id: "puntos", type: "circle", source: "puntos",
      paint: { "circle-radius": 7, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
    });
    import("maplibre-gl").then(({ default: maplibregl }) => {
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
      for (const capa of ["cantones-fill", "puntos"]) {
        m.on("mousemove", capa, (e) => {
          const p = e.features?.[0]?.properties as { name: string; texto: string } | undefined;
          if (!p) return;
          m.getCanvas().style.cursor = "pointer";
          popup.setLngLat(e.lngLat).setHTML(`<strong>${p.name}</strong><br/>${p.texto}`).addTo(m);
        });
        m.on("mouseleave", capa, () => { m.getCanvas().style.cursor = ""; popup.remove(); });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo, features, valores, puntos]);

  return (
    <div className="space-y-2">
      <div ref={ref} className="h-[380px] w-full overflow-hidden rounded-lg border border-slate-200" />
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        {cortes.length > 0 && RAMPA_AZUL.map((c, i) => (
          <span key={c} className="inline-flex items-center gap-1">
            <span className="h-3 w-5 rounded-sm" style={{ background: c }} />
            {i === 0 ? `< ${formato(cortes[0])}` : i === RAMPA_AZUL.length - 1 ? `≥ ${formato(cortes[cortes.length - 1])}` : `${formato(cortes[i - 1])} – ${formato(cortes[i])}`}
          </span>
        ))}
        <span className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded-sm bg-gray-200" />Sin dato</span>
        <span className="text-slate-400">Límites: INEC, DPA 2020</span>
      </div>
    </div>
  );
}
