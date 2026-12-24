/**
 * The Scriptable script for the iPhone widget, with the app's address filled in. The key is not in it: the first run
 * inside Scriptable asks for it and keeps it in the iPhone's Keychain.
 * Plain JavaScript for Scriptable's runtime (ListWidget, Keychain, Request…), shown to be copied from /widget.
 */
export function widgetScript(origin: string) {
  return SCRIPT.replace("__ORIGIN__", JSON.stringify(origin));
}

const SCRIPT = String.raw`// Lanita · widget para Scriptable
// Muestra lo que te queda este mes, tu próximo pago de tarjeta y tu próximo corte.
const ORIGIN = __ORIGIN__;
const KEY = "lanita-widget-key";
const CACHE = FileManager.local().joinPath(FileManager.local().documentsDirectory(), "lanita-widget.json");

const C = {
  bg: Color.dynamic(new Color("#ffffff"), new Color("#172120")),
  ink: Color.dynamic(new Color("#15211e"), new Color("#e6eeec")),
  muted: Color.dynamic(new Color("#5d6b67"), new Color("#93a39f")),
  accent: Color.dynamic(new Color("#0f5c74"), new Color("#62bcd6")),
  good: Color.dynamic(new Color("#1b7a3d"), new Color("#6fd38f")),
  bad: Color.dynamic(new Color("#b3261e"), new Color("#ff8a80")),
  warn: Color.dynamic(new Color("#9a5b00"), new Color("#f0b552")),
};

const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const money = (cents) => mxn.format(Math.round((cents || 0) / 100));
const shortDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");
function when(days, iso) {
  if (days < 0) return "venció hace " + -days + (days === -1 ? " día" : " días");
  if (days === 0) return "hoy";
  if (days === 1) return "mañana";
  return "en " + days + " días · " + shortDate(iso);
}

async function askKey(message) {
  const a = new Alert();
  a.title = "Clave del widget";
  a.message = message || "Copia la clave en Lanita (Más › Widget para iPhone) y pégala aquí.";
  const clip = Pasteboard.paste();
  a.addSecureTextField("Clave", clip && /^[A-Za-z0-9_-]{40,}$/.test(clip.trim()) ? clip.trim() : "");
  a.addAction("Guardar");
  a.addCancelAction("Cancelar");
  if ((await a.present()) === -1) return null;
  const key = a.textFieldValue(0).trim();
  if (key) Keychain.set(KEY, key);
  return key || null;
}

async function fetchSummary(key) {
  const r = new Request(ORIGIN + "/api/widget");
  r.headers = { Authorization: "Bearer " + key };
  r.timeoutInterval = 15;
  const data = await r.loadJSON();
  if (r.response.statusCode === 401) return { unauthorized: true };
  if (r.response.statusCode !== 200) throw new Error("Lanita respondió " + r.response.statusCode);
  FileManager.local().writeString(CACHE, JSON.stringify({ ...data, fetchedAt: Date.now() }));
  return data;
}

function cached() {
  const fm = FileManager.local();
  return fm.fileExists(CACHE) ? JSON.parse(fm.readString(CACHE)) : null;
}

function text(stack, value, size, color, weight) {
  const t = stack.addText(value);
  t.font = weight === "bold" ? Font.boldRoundedSystemFont(size) : weight === "semi" ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function block(stack, label, item, amountLabel) {
  const s = stack.addStack();
  s.layoutVertically();
  text(s, label.toUpperCase(), 10, C.muted, "semi");
  if (!item) {
    text(s, "Nada pendiente", 13, C.muted);
    return;
  }
  const row = s.addStack();
  row.centerAlignContent();
  const dot = row.addText("● ");
  dot.font = Font.systemFont(10);
  dot.textColor = new Color(item.color || "#5d6b67");
  text(row, item.card, 13, C.ink, "semi");
  text(s, (amountLabel ? amountLabel + " " : "") + money(item.amount), 15, C.ink, "bold");
  const late = item.overdue || item.days < 0;
  text(s, when(item.days, item.date), 11, late ? C.bad : item.days <= 3 ? C.warn : C.muted);
}

function message(w, title, body) {
  text(w, "Lanita", 12, C.accent, "semi");
  w.addSpacer(6);
  text(w, title, 14, C.ink, "semi").lineLimit = 2;
  w.addSpacer(4);
  const b = text(w, body, 11, C.muted);
  b.lineLimit = 3;
}

function build(data, stale) {
  const family = config.widgetFamily || "medium";
  const w = new ListWidget();
  w.url = ORIGIN;
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

  if (family.startsWith("accessory")) {
    if (!data) {
      text(w, "Lanita", 12, Color.white(), "semi");
      return w;
    }
    text(w, "Te queda " + money(data.left), 14, Color.white(), "bold");
    if (family === "accessoryRectangular") {
      const p = data.nextPayment;
      if (p) text(w, p.card + ": " + money(p.amount) + " " + when(p.days, p.date), 11, Color.white());
      const c = data.nextCutoff;
      if (c) text(w, "Corte " + c.card + " " + when(c.days, c.date), 11, Color.white());
    }
    return w;
  }

  w.backgroundColor = C.bg;
  w.setPadding(14, 14, 12, 14);
  if (!data) {
    message(w, "Falta la clave", "Abre Scriptable y toca este script para pegar tu clave de Lanita.");
    return w;
  }

  const head = w.addStack();
  head.layoutVertically();
  text(head, "TE QUEDA ESTE MES", 10, C.muted, "semi");
  text(head, money(data.left), family === "small" ? 24 : 28, data.left >= 0 ? C.good : C.bad, "bold");

  w.addSpacer();
  if (family === "small") {
    block(w, "Próximo pago", data.nextPayment);
  } else {
    const row = w.addStack();
    row.topAlignContent();
    block(row, "Próximo pago", data.nextPayment);
    row.addSpacer();
    block(row, "Próximo corte", data.nextCutoff, "llevas");
  }
  w.addSpacer();
  const foot = stale ? "Sin conexión · datos de " + new Date(data.fetchedAt).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Actualizado " + new Date().toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
  text(w, foot, 9, C.muted);
  return w;
}

async function main() {
  let key = Keychain.contains(KEY) ? Keychain.get(KEY) : null;
  if (!key && !config.runsInWidget) key = await askKey();

  let data = null;
  let stale = false;
  if (key) {
    try {
      let res = await fetchSummary(key);
      if (res.unauthorized && !config.runsInWidget) {
        key = await askKey("Esa clave ya no sirve. Copia la nueva en Lanita (Más › Widget para iPhone).");
        res = key ? await fetchSummary(key) : res;
      }
      data = res.unauthorized ? null : res;
    } catch (e) {
      data = cached();
      stale = true;
      if (!data && !config.runsInWidget) {
        const a = new Alert();
        a.title = "No pude conectar con Lanita";
        a.message = String(e);
        a.addAction("OK");
        await a.present();
      }
    }
  }

  const w = build(data, stale);
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentMedium();
  Script.complete();
}

await main();
`;
