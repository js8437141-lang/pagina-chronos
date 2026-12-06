const SHEET_ID = "1UY8OdTVvWH4GIr0cWRIOJf46OXJ0tzRxP2rHRzBH-3M";
const HOJA = "Link";
const CELDA = "B1:B1";

// Clave compartida con el Apps Script de Chronos (variable de entorno RESOLVER_KEY en Vercel;
// si no está cargada se usa esta). Tiene que ser IGUAL a CLAVE_RESOLVER_ del Apps Script.
const CLAVE = process.env.RESOLVER_KEY || "code&cruve-chronos-2026";

let cache = { url: "", t: 0 };

// Lee el enlace del script desde la hoja (cacheado 60 segundos)
async function obtenerBase() {
  if (cache.url && Date.now() - cache.t < 60000) return cache.url;
  const u = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(HOJA)}&range=${CELDA}&headers=0`;
  const r = await fetch(u, { redirect: "follow" });
  const txt = await r.text();
  const m = txt.match(/https:\/\/script\.google\.com\/[^",\s]+/);
  if (!m) throw new Error("No se encontró el enlace en la celda");
  cache = { url: m[0], t: Date.now() };
  return m[0];
}

// Devuelve una página a pantalla completa con la app dentro de un iframe.
// "camera" es necesario para que el escáner de QR pueda usar la cámara dentro del iframe.
function paginaIframe(res, destino) {
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Chronos</title>
  <style>
    html, body { margin:0; height:100%; overflow:hidden; }
    iframe { width:100%; height:100%; border:0; display:block; }
  </style>
</head>
<body>
  <iframe src="${destino.replace(/"/g, "&quot;")}" allow="camera *; microphone *; clipboard-write; clipboard-read; fullscreen"></iframe>
</body>
</html>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(html);
}

module.exports = async (req, res) => {
  const modo = String(req.query.modo || "").toLowerCase();
  const comercio = String(req.query.comercio || "").trim();
  const extra = String(req.query.extra || "").trim();

  if (!comercio) return res.status(400).send("Falta el comercio");

  let BASE;
  try {
    BASE = await obtenerBase();
  } catch (err) {
    return res.status(500).send("No se pudo leer el enlace de la hoja Link");
  }

  // /pase/{token}             ->  ?pase={token}&lic={licencia encontrada por el token}
  // /pase/{token}/{licencia}  ->  ?pase={token}&lic={licencia}   (si ya se conoce la licencia)
  // /grupo/{token}            ->  ?grupo={token}&lic={licencia encontrada por el token}   (PASES GRUPALES)
  // /grupo/{token}/{licencia} ->  ?grupo={token}&lic={licencia}
  // Si viene solo el token, el Apps Script busca a qué licencia pertenece (columna D de eventos_data).
  if (modo === "pase" || modo === "grupo") {
    let lic = extra;
    if (!lic) {
      lic = comercio; // si no se puede resolver, se usa el parámetro tal cual
      try {
        const r = await fetch(`${BASE}?resolverpase=${encodeURIComponent(comercio)}&key=${encodeURIComponent(CLAVE)}`, { redirect: "follow" });
        const t = (await r.text()).trim();
        if (t && !t.startsWith("<")) lic = t;
      } catch (err) {}
    }
    return paginaIframe(res, `${BASE}?${modo}=${encodeURIComponent(comercio)}&lic=${encodeURIComponent(lic)}`);
  }

  // /admin/{parametro}    ->  ?admin=true&lic={licencia}
  // /escaner/{parametro}  ->  ?escaner=true&lic={licencia}
  // La licencia se resuelve contra el Apps Script con la clave; si no responde (o devuelve
  // HTML de login) se usa el parámetro tal cual.
  if (modo === "admin" || modo === "escaner") {
    let lic = comercio;
    try {
      const r = await fetch(`${BASE}?resolver=${encodeURIComponent(comercio)}&key=${encodeURIComponent(CLAVE)}`, { redirect: "follow" });
      const t = (await r.text()).trim();
      if (t && !t.startsWith("<")) lic = t;
    } catch (err) {}
    return paginaIframe(res, `${BASE}?${modo}=true&lic=${encodeURIComponent(lic)}`);
  }

  res.status(404).send("No encontrado");
};
