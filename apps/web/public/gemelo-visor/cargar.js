// Arranque del visor 3D dentro del SIGTAR. El resto de la carpeta es el visor
// original, sin cambios (scripts/gemelo/extraer_visor.py). Aquí se piden los datos
// de la isla a la API, con la sesión de la persona, se arma window.ATLAS y se
// cargan los programas en el mismo orden que tenían en el original.
(async () => {
  "use strict";
  const { isla, programas } = document.currentScript.dataset;
  const estado = document.getElementById("status");
  const API = "/api-proxy/gemelo";

  // Al primer fallo se cortan las demás descargas; si no, taparían el aviso.
  const corte = new AbortController();

  class Aviso extends Error {}

  async function pedir(ruta) {
    const r = await fetch(API + ruta, { credentials: "same-origin", signal: corte.signal });
    if (r.status === 401) throw new Aviso("La sesión terminó. Vuelve a entrar al SIGTAR.");
    if (r.status === 403) throw new Aviso("Tu usuario no tiene acceso a Gemelo Galápagos.");
    if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
    return r.json();
  }

  function programa(src) {
    return new Promise((listo, fallo) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = listo;
      s.onerror = () => fallo(new Error(`No cargó ${src}`));
      document.body.append(s);
    });
  }

  try {
    const { islas } = await pedir("/islas");
    const datos = islas.find((i) => i.isla === isla);
    if (!datos) throw new Aviso("Los datos de esta isla todavía no están registrados.");

    let bajado = 0;
    let siguiente = 0;
    const partes = new Array(datos.partes.length);
    const bajar = async () => {
      while (siguiente < partes.length) {
        const n = siguiente++;
        partes[n] = await pedir(`/datos/${isla}/${datos.revision}/${datos.partes[n].nombre}`);
        if (corte.signal.aborted) return;
        bajado += datos.partes[n].bytes;
        estado.textContent = `Descargando ${datos.nombre}… ${Math.round((bajado / datos.bytes) * 100)} %`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, bajar));

    // Cada parte es una lista de {ruta, valor}; el orden del manifiesto importa.
    let atlas;
    for (const { ruta, valor } of partes.flat()) {
      if (!ruta.length) {
        atlas = valor;
        continue;
      }
      let nodo = atlas;
      for (const paso of ruta.slice(0, -1)) nodo = nodo[paso];
      nodo[ruta[ruta.length - 1]] = valor;
    }
    window.ATLAS = atlas;
    estado.textContent = "Cargando el terreno y las capas…";
    await Promise.all(programas.split(" ").map(programa));
  } catch (error) {
    corte.abort();
    console.error(error);
    estado.textContent = error instanceof Aviso ? error.message : "No se pudieron descargar los datos de la isla. ";
    const boton = document.createElement("button");
    boton.type = "button";
    boton.textContent = "Reintentar";
    boton.style.marginLeft = "10px";
    boton.onclick = () => location.reload();
    estado.append(boton);
  }
})();
