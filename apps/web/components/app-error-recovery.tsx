"use client";

import { useEffect, useState } from "react";

import { claimAutoReload, reportClientError } from "@/lib/client-error";

// Inline styles: under app/global-error.tsx the root layout (and with it
// globals.css) may be gone.
const screen: React.CSSProperties = {
  minHeight: "100vh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "24px",
  background: "#f8fafc",
  fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  color: "#0f172a",
};
const card: React.CSSProperties = {
  maxWidth: "420px",
  width: "100%",
  background: "#ffffff",
  border: "1px solid #e2e8f0",
  borderRadius: "16px",
  padding: "28px",
  textAlign: "center",
  boxShadow: "0 1px 2px rgba(15, 23, 42, 0.06)",
};
const button: React.CSSProperties = {
  marginTop: "16px",
  padding: "10px 18px",
  border: "none",
  borderRadius: "10px",
  background: "#0f766e",
  color: "#ffffff",
  fontSize: "14px",
  fontWeight: 600,
  cursor: "pointer",
};

/**
 * Shared by app/error.tsx and app/global-error.tsx: reports the crash and
 * reloads the page once (what people did by hand). If it crashes again within
 * a minute, it stays on a message with a button instead of looping.
 */
export function AppErrorRecovery({
  error,
  boundary,
}: {
  error: Error & { digest?: string };
  boundary: "page" | "global";
}) {
  const [reloading, setReloading] = useState(true);

  useEffect(() => {
    const autoReload = claimAutoReload();
    reportClientError(error, { boundary, autoReload });
    if (autoReload) window.location.reload();
    else setReloading(false);
  }, [error, boundary]);

  return (
    <div style={screen}>
      <div style={card} role="alert">
        <p style={{ margin: 0, fontSize: "17px", fontWeight: 600 }}>
          {reloading ? "Recargando la página…" : "No se pudo mostrar esta página"}
        </p>
        {!reloading && (
          <>
            <p style={{ margin: "10px 0 0", fontSize: "14px", lineHeight: 1.5, color: "#475569" }}>
              Ocurrió un error inesperado. Vuelve a cargar la página; si el problema
              continúa, avisa al administrador del sistema.
            </p>
            <button type="button" style={button} onClick={() => window.location.reload()}>
              Volver a cargar
            </button>
          </>
        )}
      </div>
    </div>
  );
}
