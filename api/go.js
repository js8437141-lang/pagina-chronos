const SHEET_ID = "1UY8OdTVvWH4GIr0cWRIOJf46OXJ0tzRxP2rHRzBH-3M";
const HOJA = "Link";

// Clave compartida con el Apps Script de Chronos (variable de entorno RESOLVER_KEY en Vercel;
// si no está cargada se usa esta). Tiene que ser IGUAL a CLAVE_RESOLVER_ del Apps Script.
const CLAVE = process.env.RESOLVER_KEY || "code&cruve-chronos-2026";

// Hoja "Link":  B1 = URL del Apps Script (termina en /exec)  ·  B2 = favicon (opcional)
// Títulos de pestaña (opcionales):  B3 = pase  ·  B4 = pase grupal  ·  B5 = administración  ·  B6 = puerta
const FAVICON_DEFECTO = "https://cdn-icons-png.flaticon.com/128/7436/7436980.png";

// Se usan si la celda está vacía
const TITULOS = { pase: "Pase", grupo: "Pase grupal", admin: "Chronos · Administración", escaner: "Chronos · Puerta" };
const CELDAS_TITULOS = { pase: "B3", grupo: "B4", admin: "B5", escaner: "B6" };

let cache = { url: "", icono: "", titulos: {}, t: 0 };

// Lee una sola celda de la hoja como texto
async function leerCelda(celda) {
  const u = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(HOJA)}&range=${celda}:${celda}&headers=0`;
  const r = await fetch(u, { redirect: "follow" });
  if (!r.ok) throw new Error("No se pudo leer la hoja");
  return (await r.text()).trim().replace(/^"|"$/g, "").replace(/""/g, '"').trim();
}

// Acepta un link https a una imagen o un link para compartir de Drive; si no, usa el ícono por defecto
function normalizarIcono(v) {
  const drive = v.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{20,})/);
  if (drive) return `https://drive.google.com/thumbnail?id=${drive[1]}&sz=w128`;
  return /^https:\/\/[^\s"<>]+$/i.test(v) ? v : FAVICON_DEFECTO;
}

// URL del sistema, favicon y títulos (cacheados 60 segundos)
async function obtenerConfig() {
  if (cache.url && Date.now() - cache.t < 60000) return cache;
  const fija = String(process.env.APPS_SCRIPT_URL || "").trim();
  const opcional = (celda) => leerCelda(celda).catch(() => ""); // si falla, la página abre igual
  const modos = Object.keys(CELDAS_TITULOS);
  const [b1, b2, ...textos] = await Promise.all([
    fija ? fija : leerCelda("B1"),
    opcional("B2"),
    ...modos.map((m) => opcional(CELDAS_TITULOS[m])),
  ]);
  const titulos = {};
  modos.forEach((m, i) => { titulos[m] = textos[i].slice(0, 80) || TITULOS[m]; });
  const m = b1.match(/https:\/\/script\.google\.com\/[^",\s]+/);
  if (!m) throw new Error("No se encontró el enlace en la celda B1");
  cache = { url: m[0], icono: normalizarIcono(b2), titulos, t: Date.now() };
  return cache;
}


// Devuelve una página a pantalla completa con la app dentro de un iframe.
// "camera" es necesario para que el escáner de QR pueda usar la cámara dentro del iframe.
// El link queda fijo (el iframe no cambia la barra de direcciones); el título y el ícono de la pestaña
// los actualiza la página interna con postMessage ({ chronos: "pestana", titulo, icono }).
function paginaIframe(res, destino, titulo, icono) {
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${titulo.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</title>
  <link rel="icon" id="ico" href="${icono.replace(/&/g, "&amp;")}">
  <style>
    html, body { margin:0; height:100%; overflow:hidden; }
    iframe { width:100%; height:100%; border:0; display:block; }
  </style>
</head>
<body>
  <iframe src="${destino.replace(/"/g, "&quot;")}" allow="camera *; microphone *; clipboard-write; clipboard-read; fullscreen"></iframe>
  <script>
    // Solo se aceptan mensajes de Google (donde corre el Apps Script). Título como texto; ícono solo https o imagen en base64.
    window.addEventListener("message", function (e) {
      if (!/^https:[/][/]([a-z0-9-]+[.])*(googleusercontent|google)[.]com$/i.test(e.origin)) return;
      var d = e.data;
      if (!d || d.chronos !== "pestana") return;
      if (typeof d.titulo === "string" && d.titulo.trim()) document.title = d.titulo.trim().slice(0, 80);
      if (typeof d.icono === "string" && /^(https:[/][/]|data:image[/](png|jpeg|webp|gif);base64,)/i.test(d.icono) && d.icono.length < 300000)
        document.getElementById("ico").setAttribute("href", d.icono);
    });
  </script>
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

  let config;
  try {
    config = await obtenerConfig();
  } catch (err) {
    return res.status(500).send("No se pudo leer el enlace de la hoja Link");
  }
  const BASE = config.url;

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
    return paginaIframe(res, `${BASE}?${modo}=${encodeURIComponent(comercio)}&lic=${encodeURIComponent(lic)}`, config.titulos[modo], config.icono);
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
    return paginaIframe(res, `${BASE}?${modo}=true&lic=${encodeURIComponent(lic)}`, config.titulos[modo], config.icono);
  }

  res.status(404).send("No encontrado");
};
