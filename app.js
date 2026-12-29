"use strict";
const KEY = "mi-panel-v1";
const LISTS = ["ventas", "movimientos", "clientes", "cuentas", "habitos", "tareas", "huchas"];
const SECTIONS = { resumen: "Resumen", ventas: "Ventas", cuentas: "Cuentas", clientes: "Clientes", dinero: "Dinero", habitos: "Hábitos", tareas: "Tareas", huchas: "Huchas", logros: "Logros" };
const DAYS = ["L", "M", "X", "J", "V", "S", "D"];
const DAY_NAMES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const CATS = ["Proveedores", "Nóminas", "Alquiler y suministros", "Impuestos y cuotas", "Marketing", "Programas", "Transporte", "Personal", "Otros"];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const fromIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d || 1); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fmt = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: "always" });
const money = (cents) => fmt.format(cents / 100);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const shortDate = (s) => fromIso(s).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
const monthName = (m, opts = { month: "long", year: "numeric" }) => fromIso(m + "-01").toLocaleDateString("es-ES", opts);
const shiftMonth = (m, n) => { const d = fromIso(m + "-01"); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

/* Acepta "1.234,56", "1234,56", "1234.56" y "-20". Devuelve céntimos o NaN. */
function parseMoney(text) {
  let s = String(text).replace(/[€\s]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^-?\d{1,11}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
}

/* ---------- datos ---------- */
const emptyDb = () => ({ ...Object.fromEntries(LISTS.map((k) => [k, []])), meta: { objetivo: 0 } });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isMonth = (s) => /^\d{4}-\d{2}$/.test(s);
const cents = (n) => (Number.isFinite(n) ? Math.round(n) : 0);
const str = (s) => String(s ?? "");
function clean(raw) {
  if (!raw || typeof raw !== "object" || !LISTS.some((k) => Array.isArray(raw[k]))) throw new Error("formato");
  const out = emptyDb();
  out.meta.objetivo = Math.max(0, cents(raw.meta?.objetivo));
  for (const k of LISTS) {
    out[k] = (Array.isArray(raw[k]) ? raw[k] : []).filter((x) => x && typeof x === "object").map((x) => {
      const o = { ...x, id: String(x.id || uid()) };
      if (k === "ventas" || k === "movimientos") Object.assign(o, { fecha: isDate(o.fecha) ? o.fecha : today(), importe: cents(o.importe), concepto: str(o.concepto), cuenta: str(o.cuenta) });
      if (k === "ventas") o.cliente = str(o.cliente);
      if (["clientes", "cuentas", "habitos", "tareas"].includes(k)) o.nombre = str(o.nombre) || "Sin nombre";
      if (k === "huchas") Object.assign(o, { nombre: str(o.nombre) || "Sin nombre", emoji: str(o.emoji).slice(0, 8) || "🐷", meta: Math.max(1, cents(o.meta)), llevas: Math.max(0, cents(o.llevas)) });
      if (k === "cuentas") o.inicial = cents(o.inicial);
      if (k === "tareas") { o.fecha = isDate(o.fecha) ? o.fecha : ""; o.hecha = !!o.hecha; }
      if (k === "clientes") {
        o.cuota = cents(o.cuota);
        o.desde = isMonth(o.desde) ? o.desde : today().slice(0, 7);
        o.hasta = isMonth(o.hasta) ? o.hasta : "";
        o.pagos = Object.fromEntries(Object.entries(o.pagos || {}).filter(([m, p]) => isMonth(m) && p && Number.isFinite(p.importe) && isDate(p.fecha)));
      }
      if (k === "habitos") {
        o.hora = str(o.hora);
        o.dias = Array.isArray(o.dias) ? o.dias.filter((d) => d >= 0 && d <= 6) : [];
        o.hechos = o.hechos && typeof o.hechos === "object" ? o.hechos : {};
      }
      return o;
    });
  }
  return out;
}
let db = emptyDb();
let canSave = true;
function load() {
  let text = null;
  try { text = localStorage.getItem(KEY); } catch { canSave = false; }
  if (!text) return;
  try { db = clean(JSON.parse(text)); }
  catch { try { localStorage.setItem(KEY + "-danado", text); } catch { canSave = false; } }
}
function save() {
  /* cualquier cambio nuevo invalida el "Deshacer" anterior para no pisarlo */
  undo = null;
  hideToast();
  try { localStorage.setItem(KEY, JSON.stringify(db)); canSave = true; } catch { canSave = false; }
  if (!canSave) toast("No se pueden guardar los cambios en este navegador. Guarda una copia.", false);
}

/* Todo lo que entra y sale: ventas, cobros de clientes, movimientos y traspasos. */
function ledger() {
  const rows = [];
  for (const v of db.ventas) rows.push({ src: "ventas", id: v.id, fecha: v.fecha, concepto: v.concepto, detalle: v.cliente ? "Venta a " + v.cliente : "Venta", importe: v.importe, cuenta: v.cuenta });
  for (const c of db.clientes) for (const [mes, p] of Object.entries(c.pagos)) rows.push({ src: "pago", id: c.id, mes, fecha: p.fecha, concepto: c.nombre, detalle: "Cuota de " + monthName(mes), importe: p.importe, cuenta: p.cuenta });
  for (const m of db.movimientos) rows.push({ src: "movimientos", id: m.id, fecha: m.fecha, concepto: m.concepto, importe: m.importe, cuenta: m.cuenta, destino: m.destino, neutro: !!(m.ajuste || m.destino),
    detalle: m.destino ? "Traspaso" : m.ajuste ? "Ajuste de saldo" : m.importe >= 0 ? "Ingreso" : m.categoria || "Gasto", categoria: m.categoria });
  return rows.sort((a, b) => b.fecha.localeCompare(a.fecha));
}
function totals(month, rows = ledger()) {
  let inn = 0, out = 0;
  for (const r of rows) if (!r.neutro && r.fecha.startsWith(month)) r.importe >= 0 ? (inn += r.importe) : (out -= r.importe);
  return { inn, out, net: inn - out };
}
/* Un traspaso se guarda en positivo: sale de "cuenta" y entra en "destino". */
const balance = (acc, rows = ledger()) => sum(rows, (r) => (r.destino === undefined || r.destino === null ? (r.cuenta === acc.id ? r.importe : 0) : (r.destino === acc.id ? r.importe : 0) - (r.cuenta === acc.id ? r.importe : 0))) + acc.inicial;
const totalMoney = () => { const rows = ledger(); return sum(db.cuentas, (c) => balance(c, rows)); };
const accName = (id) => db.cuentas.find((c) => c.id === id)?.nombre;

const clientsOf = (m) => db.clientes.filter((c) => c.pagos[m] || (c.desde <= m && !(c.hasta && c.hasta < m)));
const sortedHabits = () => [...db.habitos].sort((a, b) => (a.hora || "99").localeCompare(b.hora || "99"));
const habitsOn = (date) => sortedHabits().filter((h) => h.dias.includes((date.getDay() + 6) % 7));
/* Días programados seguidos cumplidos. Hoy sin marcar todavía no rompe la racha. */
function streak(h) {
  let n = 0;
  if (!h.dias.length) return 0;
  for (let i = 0; i < 1000; i++) {
    const d = addDays(new Date(), -i);
    if (!h.dias.includes((d.getDay() + 6) % 7)) continue;
    if (h.hechos[iso(d)]) n++;
    else if (i > 0) break;
  }
  return n;
}
const taskOrder = (a, b) => a.hecha - b.hecha || (a.fecha || "9999").localeCompare(b.fecha || "9999") || (b.prioridad === "alta") - (a.prioridad === "alta");

/* ---------- piezas ---------- */
let view = "resumen", month = today().slice(0, 7), week = monday(new Date()), taskFilter = "pendientes", query = "";

const icon = (k) => `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${ICONS[k]}</svg>`;
const btn = (act, label, extra = "", cls = "btn") => `<button type="button" class="${cls}" data-act="${act}" ${extra}>${label}</button>`;
const add = (type, label, cls = "btn primary") => btn("new", label, `data-type="${type}"`, cls);
const monthNav = () => `<div class="stepper">${btn("month", icon("prev"), 'data-n="-1" aria-label="Mes anterior"', "")}<strong aria-live="polite">${cap(monthName(month))}</strong>${btn("month", icon("next"), 'data-n="1" aria-label="Mes siguiente"', "")}</div>${month !== today().slice(0, 7) ? btn("thismonth", "Volver a hoy", "", "link") : ""}`;
const EMOJI = { "Resumen": "👋", "Ventas": "🧾", "Cuentas": "📒", "Clientes mensuales": "🤝", "Dinero": "💶", "Horario semanal": "🗓️", "Tareas": "📌", "Huchas": "🐷", "Logros": "🏆" };
const head = (title, actions = "", sub = "") => `<div class="head"><h1>${title} <span class="hemo" aria-hidden="true">${EMOJI[title] || ""}</span></h1><div class="actions">${actions}</div></div>${sub ? `<div class="subhead">${sub}</div>` : ""}`;
const stats = (items) => `<dl class="stats">${items.map(([l, v, c = ""]) => `<div class="${c}"><dt>${l}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
const empty = (title, text, action = "") => `<div class="empty"><p><strong>${title}.</strong> ${text}</p>${action}</div>`;
const meter = (key, ratio, label) => `<div class="meter" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><i data-meter="${esc(key)}" data-v="${Math.min(1, Math.max(0, ratio))}"></i></div>`;
const tools = (type, id, name) => `<span class="tools">${btn("edit", icon("edit"), `data-type="${type}" data-id="${esc(id)}" aria-label="Editar ${esc(name)}" title="Editar"`, "tool")}${btn("del", icon("trash"), `data-type="${type}" data-id="${esc(id)}" aria-label="Borrar ${esc(name)}" title="Borrar"`, "tool")}</span>`;
const signed = (n) => `<span class="amt ${n >= 0 ? "pos" : "neg"}">${n > 0 ? "+" : ""}${money(n)}</span>`;
const panel = (title, body, extra = "", cls = "") => `<section class="panel ${cls}"><header><h2>${title}</h2>${extra}</header>${body}</section>`;
const search = (label) => `<input type="search" class="search" id="q" placeholder="${label}" aria-label="${label}" value="${esc(query)}">`;

function moneyRow(r) {
  const accounts = r.destino != null ? `${accName(r.cuenta) || "Sin cuenta"} → ${accName(r.destino) || "Sin cuenta"}` : accName(r.cuenta) || "";
  return `<li class="row" data-q="${esc(`${r.concepto} ${r.detalle} ${accounts}`.toLowerCase())}"><span class="grow">${esc(r.concepto)}<small>${shortDate(r.fecha)} · ${esc(r.detalle)}${accounts ? " · " + esc(accounts) : ""}</small></span>${r.destino != null ? `<span class="amt">${money(r.importe)}</span>` : signed(r.importe)}${
    r.src === "pago"
      ? `<span class="tools">${btn("unpay", icon("undo"), `data-id="${esc(r.id)}" data-mes="${r.mes}" aria-label="Anular cobro de ${esc(r.concepto)}" title="Anular cobro"`, "tool")}</span>`
      : tools(r.src, r.id, r.concepto)}</li>`;
}
const rowList = (rows) => `<ul class="list" id="rows">${rows.map(moneyRow).join("")}</ul><p class="noresult" hidden>Nada coincide con tu búsqueda.</p>`;

function taskRow(t) {
  const late = !t.hecha && t.fecha && t.fecha < today();
  const when = !t.fecha ? "Sin fecha" : t.fecha === today() ? "Hoy" : t.fecha === iso(addDays(new Date(), 1)) ? "Mañana" : shortDate(t.fecha);
  return `<li class="row ${t.hecha ? "done" : ""}">${btn("task", "", `data-id="${esc(t.id)}" aria-pressed="${t.hecha}" aria-label="Hecha: ${esc(t.nombre)}"`, "check")}<span class="grow"><span class="title">${esc(t.nombre)}</span><small class="${late ? "late" : ""}">${late ? "Atrasada · " : ""}${when}</small></span>${t.prioridad === "alta" && !t.hecha ? '<span class="tag">Alta</span>' : ""}${tools("tareas", t.id, t.nombre)}</li>`;
}

function chart() {
  const rows = ledger();
  const data = [-5, -4, -3, -2, -1, 0].map((n) => shiftMonth(month, n)).map((m) => ({ m, ...totals(m, rows) }));
  const max = Math.max(1, ...data.flatMap((d) => [d.inn, d.out]));
  const h = (v) => (v ? Math.max(3, (v / max) * 100) : 0);
  return `<div class="legend"><span><i></i>Entra</span><span><i class="o"></i>Sale</span></div><div class="bars">${data.map((d) => {
    const label = `${cap(monthName(d.m))}: entra ${money(d.inn)}, sale ${money(d.out)}`;
    return `<figure tabindex="0" data-tip="${label}" aria-label="${label}"><div class="pair"><i style="height:${h(d.inn)}%"></i><i style="height:${h(d.out)}%"></i></div><figcaption>${monthName(d.m, { month: "short" })}</figcaption></figure>`;
  }).join("")}</div><p class="tip" aria-hidden="true">${data.some((d) => d.inn || d.out) ? "Pasa o toca un mes para ver las cifras." : "El gráfico se llenará con tus ventas y gastos."}</p>`;
}

/* En el móvil, explica cómo dejar la app en la pantalla de inicio. */
let installEvent = null;
function installHint() {
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (installed || !matchMedia("(pointer: coarse)").matches) return "";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return `<div class="install"><p><strong>Instálala en el móvil antes de apuntar nada.</strong> ${installEvent ? "Tendrá su propio icono y abrirá sin conexión." : ios ? "En Safari pulsa Compartir y luego «Añadir a pantalla de inicio»." : "Abre el menú del navegador y pulsa «Instalar aplicación» o «Añadir a pantalla de inicio»."}</p>${installEvent ? btn("install", "Instalar", "", "btn primary") : ""}</div>`;
}

/* ---------- vistas ---------- */
/* Frase del día: siempre sale de tus propios datos. */
function chispa() {
  const best = db.habitos.map((h) => [streak(h), h.nombre]).sort((a, b) => b[0] - a[0])[0];
  const sold = sum(db.ventas.filter((v) => v.fecha === today()), (v) => v.importe);
  const late = db.tareas.filter((t) => !t.hecha && t.fecha && t.fecha < today()).length;
  if (sold) return `🤑 Hoy has vendido ${money(sold)}.`;
  if (best?.[0] >= 2) return `🔥 ${best[0]} días seguidos con «${best[1]}». No lo rompas.`;
  if (late) return `🐌 ${late === 1 ? "Una tarea se está" : late + " tareas se están"} haciendo vieja${late === 1 ? "" : "s"}.`;
  if (db.ventas.length) return "☕ Todavía no hay ventas hoy. A por la primera.";
  return "🐣 Esto está recién estrenado.";
}
function logros() {
  const byMonth = {};
  for (const r of ledger()) if (!r.neutro && r.importe > 0) byMonth[r.fecha.slice(0, 7)] = (byMonth[r.fecha.slice(0, 7)] || 0) + r.importe;
  const best = Math.max(0, ...Object.values(byMonth)), run = Math.max(0, ...db.habitos.map(streak));
  const done = db.tareas.filter((t) => t.hecha).length, paid = sum(db.clientes, (c) => Object.keys(c.pagos).length);
  return [["🎉", "Primera venta", "Apunta una venta", db.ventas.length, 1], ["🛍️", "Racha comercial", "10 ventas apuntadas", db.ventas.length, 10],
    ["💰", "Mes de mil", "Ingresa 1.000 € en un mes", best / 100, 1000], ["🚀", "Mes de cinco mil", "Ingresa 5.000 € en un mes", best / 100, 5000],
    ["🤝", "Clientela fija", "5 clientes mensuales", db.clientes.length, 5], ["💸", "Cobrador", "10 cuotas cobradas", paid, 10],
    ["🔥", "Una semana seguida", "7 días seguidos con un hábito", run, 7], ["🧘", "Un mes seguido", "30 días seguidos con un hábito", run, 30],
    ["✅", "Manos a la obra", "10 tareas hechas", done, 10], ["🐷", "Cerdito lleno", "Completa una hucha", db.huchas.filter((h) => h.llevas >= h.meta).length, 1]];
}
/* la hucha se llena de abajo arriba según lo ahorrado */
const piggy = (id, ratio) => `<svg class="piggy" viewBox="0 0 32 32" aria-hidden="true"><defs><clipPath id="fill-${esc(id)}"><rect x="0" y="${31 - 25 * Math.min(1, ratio)}" width="32" height="32"/></clipPath></defs><g class="empty-pig">${LOGO}</g><g clip-path="url(#fill-${esc(id)})">${LOGO}</g></svg>`;

const views = {
  huchas() {
    return head("Huchas", add("huchas", "Nueva hucha")) + (db.huchas.length
      ? `<p class="note">Sirven para seguir tus caprichos y objetivos. No mueven el dinero de tus cuentas.</p><ul class="pigs">${db.huchas.map((h) => { const r = h.llevas / h.meta; return `<li>${piggy(h.id, r)}<div class="grow"><strong>${esc(h.emoji)} ${esc(h.nombre)}</strong><small>${money(h.llevas)} de ${money(h.meta)}</small><small>${r >= 1 ? "🎊 ¡Conseguido!" : `Faltan ${money(h.meta - h.llevas)}`}</small></div><span class="acts">${btn("feed", "Meter", `data-id="${esc(h.id)}" data-sign="1" aria-label="Meter en ${esc(h.nombre)}"`, "chip")}${btn("feed", "Sacar", `data-id="${esc(h.id)}" data-sign="-1" aria-label="Sacar de ${esc(h.nombre)}"`, "chip")}${tools("huchas", h.id, h.nombre)}</span></li>`; }).join("")}</ul>`
      : empty("Ninguna hucha todavía", "Unas vacaciones, una moto, un colchón… 🏖️", add("huchas", "Crear hucha", "link")));
  },
  logros() {
    const list = logros(), got = list.filter((l) => l[3] >= l[4]).length;
    return head("Logros") + `<p class="note">${got} de ${list.length} conseguidos.</p>${meter("logros", got / list.length, "Logros conseguidos")}<ul class="medals">${list.map(([e, n, how, v, goal]) => `<li class="${v >= goal ? "got" : ""}"><span aria-hidden="true">${e}</span><strong>${n}</strong><small>${how}</small><small>${v >= goal ? "Conseguido" : `${Math.floor(v)} de ${goal}`}</small></li>`).join("")}</ul>`;
  },
  resumen() {
    const t = totals(month), total = totalMoney(), pending = db.tareas.filter((x) => !x.hecha).sort(taskOrder);
    const clients = clientsOf(month), unpaid = clients.filter((c) => !c.pagos[month]);
    const habits = habitsOn(new Date()), now = today(), done = habits.filter((h) => h.hechos[now]).length;
    const steps = [[db.cuentas.length, "dinero", "Apunta el dinero que tienes", "cuentas"], [db.ventas.length, "ventas", "Registra tu primera venta", "ventas"], [db.clientes.length, "clientes", "Añade un cliente mensual", "clientes"], [db.habitos.length, "habitos", "Crea un hábito", "habitos"]];
    const next = steps.filter((s) => !s[0]);
    return head("Resumen", add("ventas", "Añadir venta") + add("gasto", "Añadir gasto", "btn"), `<p class="date">${cap(new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" }))}</p>`) +
      `<p class="spark">${esc(chispa())}</p>` +
      installHint() +
      (next.length === steps.length ? `<p class="note">Todavía no hay nada apuntado. Empieza por ${add("cuentas", "el dinero que tienes", "link")} o por ${add("ventas", "tu primera venta", "link")}.</p>` : "") +
      `<dl class="total"><dt>Dinero disponible</dt><dd class="${total < 0 ? "neg" : ""}">${money(total)}</dd></dl>
      ${db.cuentas.length ? `<ul class="accounts">${db.cuentas.map((c) => `<li><span>${esc(c.nombre)}</span><span>${money(balance(c))}</span></li>`).join("")}</ul>` : ""}
      <div class="monthline">${monthNav()}</div>${stats([["Ingresos", money(t.inn)], ["Gastos", money(t.out)], ["Resultado", money(t.net), t.net < 0 ? "neg" : ""]])}
      <div class="grid">${panel("Tareas pendientes", pending.length ? `<ul class="list">${pending.slice(0, 5).map(taskRow).join("")}</ul>` : empty("Sin pendientes", "", add("tareas", "Añadir tarea", "link")), pending.length > 5 ? `<a href="#tareas">Ver las ${pending.length}</a>` : pending.length ? add("tareas", "Añadir", "link") : "")}
      ${panel("Hábitos de hoy", habits.length ? `<ul class="list">${habits.map((h) => `<li class="row">${btn("habit", "", `data-id="${esc(h.id)}" data-day="${now}" aria-pressed="${!!h.hechos[now]}" aria-label="${esc(h.nombre)}"`, "check")}<span class="grow">${esc(h.nombre)}</span><span class="muted">${esc(h.hora)}</span></li>`).join("")}</ul>` : empty("Nada para hoy", "", add("habitos", "Añadir hábito", "link")), habits.length ? `<span class="muted">${done} de ${habits.length}</span>` : "")}
      ${panel("Cuotas por cobrar", unpaid.length ? `<ul class="list">${unpaid.map((c) => `<li class="row"><span class="grow">${esc(c.nombre)}</span><span class="amt">${money(c.cuota)}</span>${btn("pay", "Cobrar", `data-id="${esc(c.id)}" aria-label="Cobrar a ${esc(c.nombre)}"`, "chip")}</li>`).join("")}</ul>` : empty(clients.length ? "Todo cobrado" : "Sin clientes mensuales", "", clients.length ? "" : add("clientes", "Añadir cliente", "link")), `<span class="muted">${cap(monthName(month, { month: "long" }))}</span>`)}
      ${panel("Últimos 6 meses", chart())}</div>`;
  },
  ventas() {
    const list = ledger().filter((r) => r.src === "ventas" && r.fecha.startsWith(month));
    const total = sum(list, (r) => r.importe), goal = db.meta.objetivo;
    const prev = sum(db.ventas.filter((v) => v.fecha.startsWith(shiftMonth(month, -1))), (v) => v.importe);
    const change = prev ? Math.round(((total - prev) / prev) * 100) : null;
    return head("Ventas", add("ventas", "Añadir venta"), monthNav()) +
      stats([["Vendido", money(total)], ["Ventas", list.length], ["Venta media", money(list.length ? Math.round(total / list.length) : 0)], ["Frente al mes anterior", change === null ? "—" : `${change >= 0 ? "+" : ""}${change} %`]]) +
      `<div class="goal">${goal ? `<p>${total >= goal ? "Objetivo cumplido" : `Faltan ${money(goal - total)}`} <span class="muted">de ${money(goal)}</span></p>${meter("goal", total / goal, "Objetivo de ventas")}` : ""}${btn("goal", goal ? "Cambiar objetivo" : "Poner objetivo mensual", "", "link")}</div>` +
      (list.length ? search("Buscar venta o cliente") + rowList(list) : empty("No hay ventas este mes", "🦗", add("ventas", "Añadir venta")));
  },
  cuentas() {
    const all = ledger(), t = totals(month, all), list = all.filter((r) => r.fecha.startsWith(month));
    const cats = {};
    for (const r of list) if (!r.neutro && r.importe < 0) cats[r.categoria || "Otros"] = (cats[r.categoria || "Otros"] || 0) - r.importe;
    const catList = Object.entries(cats).sort((a, b) => b[1] - a[1]);
    return head("Cuentas", add("ingreso", "Añadir ingreso") + add("gasto", "Añadir gasto", "btn") + (all.length ? btn("csv", "Exportar a Excel", 'title="Descarga todos los movimientos en CSV"') : ""), monthNav()) +
      stats([["Entra", money(t.inn)], ["Sale", money(t.out)], ["Beneficio", money(t.net), t.net < 0 ? "neg" : ""]]) +
      (catList.length ? panel("Gastos por categoría", `<ul class="cats">${catList.map(([c, v]) => `<li><span>${esc(c)}</span><b>${money(v)}</b>${meter("cat-" + c, v / catList[0][1], esc(c))}</li>`).join("")}</ul>`) : "") +
      (list.length ? search("Buscar movimiento") + rowList(list) : empty("No hay movimientos este mes", "Las ventas y los cobros aparecen aquí automáticamente.", add("gasto", "Añadir gasto")));
  },
  clientes() {
    const list = clientsOf(month).sort((a, b) => !!a.pagos[month] - !!b.pagos[month] || a.nombre.localeCompare(b.nombre, "es"));
    const total = sum(list, (c) => c.pagos[month]?.importe ?? c.cuota), paid = sum(list, (c) => c.pagos[month]?.importe ?? 0);
    const others = db.clientes.filter((c) => !list.includes(c));
    const row = (c, active) => `<li class="row"><span class="grow">${esc(c.nombre)}<small>Desde ${monthName(c.desde)}${c.hasta ? " · Último mes: " + monthName(c.hasta) : ""}</small></span><span class="amt">${money(c.pagos[month]?.importe ?? c.cuota)}</span>${!active ? "" : c.pagos[month] ? btn("unpay", "Cobrado", `data-id="${esc(c.id)}" data-mes="${month}" title="Anular cobro" aria-label="Cobrado. Anular cobro de ${esc(c.nombre)}"`, "chip on") : btn("pay", "Cobrar", `data-id="${esc(c.id)}" aria-label="Cobrar a ${esc(c.nombre)}"`, "chip")}${tools("clientes", c.id, c.nombre)}</li>`;
    return head("Clientes mensuales", add("clientes", "Añadir cliente"), monthNav()) +
      stats([["Clientes", list.length], ["Cuotas", money(total)], ["Cobrado", money(paid)], ["Pendiente", money(Math.max(0, total - paid))]]) +
      (list.length ? `<ul class="list">${list.map((c) => row(c, true)).join("")}</ul>` : empty("No hay clientes este mes", "", add("clientes", "Añadir cliente"))) +
      (others.length ? `<details><summary>Fuera de este mes (${others.length})</summary><ul class="list">${others.map((c) => row(c, false)).join("")}</ul></details>` : "");
  },
  dinero() {
    const rows = ledger(), total = sum(db.cuentas, (c) => balance(c, rows));
    const loose = rows.filter((r) => r.destino == null && !accName(r.cuenta));
        return head("Dinero", add("cuentas", "Añadir cuenta") + (db.cuentas.length > 1 ? btn("transfer", "Traspasar") : "")) +
      `<dl class="total"><dt>Total</dt><dd class="${total < 0 ? "neg" : ""}">${money(total)}</dd></dl>` +
      (db.cuentas.length ? `<ul class="list">${db.cuentas.map((c) => { const b = balance(c, rows); return `<li class="row"><span class="grow">${esc(c.nombre)}</span><span class="amt ${b < 0 ? "neg" : ""}">${money(b)}</span><span class="acts">${btn("adjust", "Meter", `data-id="${esc(c.id)}" data-sign="1" aria-label="Meter dinero en ${esc(c.nombre)}"`, "chip")}${btn("adjust", "Sacar", `data-id="${esc(c.id)}" data-sign="-1" aria-label="Sacar dinero de ${esc(c.nombre)}"`, "chip")}${tools("cuentas", c.id, c.nombre)}</span></li>`; }).join("")}</ul>` : empty("No hay cuentas", "Añade una por cada sitio donde tengas dinero: banco, efectivo, ahorros.", add("cuentas", "Añadir cuenta", "link"))) +
      (db.cuentas.length && loose.length ? `<p class="note">Hay ${loose.length} ${loose.length === 1 ? "movimiento sin cuenta, que no cuenta" : "movimientos sin cuenta, que no cuentan"} en este total. Edítalos en <a href="#cuentas">Cuentas</a> para asignarles una.</p>` : "");
  },
  habitos() {
    const days = DAYS.map((_, i) => addDays(week, i)), list = sortedHabits(), now = today();
    let planned = 0, done = 0;
    for (const h of list) days.forEach((d, i) => { if (h.dias.includes(i)) { planned++; if (h.hechos[iso(d)]) done++; } });
    const range = `${days[0].toLocaleDateString("es-ES", { day: "numeric", month: "short" })} – ${days[6].toLocaleDateString("es-ES", { day: "numeric", month: "short" })}`;
    const nav = `<div class="stepper">${btn("week", icon("prev"), 'data-n="-7" aria-label="Semana anterior"', "")}<strong aria-live="polite">${range}</strong>${btn("week", icon("next"), 'data-n="7" aria-label="Semana siguiente"', "")}</div>${iso(week) !== iso(monday(new Date())) ? btn("thisweek", "Volver a hoy", "", "link") : ""}`;
    return head("Horario semanal", add("habitos", "Añadir hábito"), nav) + (!list.length ? empty("No hay hábitos", "Añade uno y elige los días y la hora.") :
      `<p class="note">Esta semana: ${done} de ${planned} cumplidos.</p>
      <ul class="habits">${list.map((h) => { const s = streak(h); return `<li class="habit"><header><span class="time">${esc(h.hora)}</span><span class="grow">${esc(h.nombre)}<small>${s ? `${s >= 3 ? "🔥 " : ""}${s} ${s === 1 ? "día" : "días"} seguidos`.replace("1 día seguidos", "1 día seguido") : ""}</small></span>${tools("habitos", h.id, h.nombre)}</header><div class="weekrow">${days.map((d, i) => `<div class="${iso(d) === now ? "today" : ""}"><span>${DAYS[i]} ${d.getDate()}</span>${h.dias.includes(i) ? btn("habit", "", `data-id="${esc(h.id)}" data-day="${iso(d)}" ${iso(d) > now ? "disabled" : ""} aria-pressed="${!!h.hechos[iso(d)]}" aria-label="${esc(h.nombre)}, ${DAY_NAMES[i]} ${d.getDate()}"`, "check") : '<span class="rest" title="No toca">·</span>'}</div>`).join("")}</div></li>`; }).join("")}</ul>`);
  },
  tareas() {
    const count = { pendientes: db.tareas.filter((t) => !t.hecha).length, hechas: db.tareas.filter((t) => t.hecha).length, todas: db.tareas.length };
    const list = db.tareas.filter((t) => taskFilter === "todas" || t.hecha === (taskFilter === "hechas")).sort(taskOrder);
    const now = today();
    const groups = taskFilter !== "pendientes" ? [["", list]] : [["Atrasadas", list.filter((t) => t.fecha && t.fecha < now)], ["Hoy", list.filter((t) => t.fecha === now)], ["Próximas", list.filter((t) => t.fecha > now)], ["Sin fecha", list.filter((t) => !t.fecha)]];
    return head("Tareas", add("tareas", "Añadir con fecha", "btn") + (count.hechas ? btn("cleardone", "Borrar hechas") : "")) +
      `<form class="quick" id="quick"><input name="nombre" id="quickname" placeholder="Nueva tarea" aria-label="Nueva tarea" autocomplete="off" maxlength="200"><button class="btn primary">Añadir</button></form>
      <div class="filters">${["pendientes", "hechas", "todas"].map((f) => btn("filter", `${cap(f)} <span>${count[f]}</span>`, `data-f="${f}" aria-pressed="${taskFilter === f}"`, "chip")).join("")}</div>` +
      (list.length ? groups.filter((g) => g[1].length).map(([name, g]) => `${name ? `<h2 class="group ${name === "Atrasadas" ? "late" : ""}">${name}</h2>` : ""}<ul class="list">${g.map(taskRow).join("")}</ul>`).join("") : empty(taskFilter === "hechas" ? "No hay tareas hechas" : "No hay tareas", ""));
  },
};

const meters = {};
function filterRows() {
  const ul = $("#rows");
  if (!ul) return;
  let shown = 0;
  for (const li of ul.children) { li.hidden = !li.dataset.q.includes(query.toLowerCase().trim()); if (!li.hidden) shown++; }
  ul.hidden = !shown;
  $(".noresult").hidden = !!shown;
}
const keyOf = (el) => (el?.dataset?.act ? Object.entries(el.dataset).map(([k, v]) => `[data-${k}="${CSS.escape(v)}"]`).join("") : el?.id ? "#" + el.id : "");
function render() {
  const key = keyOf(document.activeElement);
  $("#nav").innerHTML = Object.entries(SECTIONS).map(([k, l]) => `<a href="#${k}" ${k === view ? 'aria-current="page"' : ""}>${icon(k)}<span>${l}</span></a>`).join("") + `<button type="button" class="morebtn" data-act="more" aria-haspopup="dialog" ${["dinero", "habitos", "tareas", "huchas", "logros"].includes(view) ? 'aria-current="true"' : ""}>${icon("more")}<span>Más</span></button>`;
  $("#main").innerHTML = views[view]();
  /* la barra de progreso parten del valor anterior para que el cambio se vea */
  const bars = [...document.querySelectorAll("[data-meter]")];
  for (const i of bars) i.style.transform = `scaleX(${meters[i.dataset.meter] ?? 0})`;
  if (bars.length) void $("#main").offsetWidth;
  for (const i of bars) { meters[i.dataset.meter] = i.dataset.v; i.style.transform = `scaleX(${i.dataset.v})`; }
  filterRows();
  if (key) $("#main").querySelector(key)?.focus({ preventScroll: true });
}

/* ---------- formularios ---------- */
const field = (label, name, value = "", attrs = "") => `<label>${label}<input name="${name}" value="${esc(value)}" maxlength="200" ${attrs}></label>`;
const amountField = (label, name, c) => field(label, name, c == null ? "" : (c / 100).toFixed(2).replace(".", ","), 'inputmode="decimal" autocomplete="off" placeholder="0,00" required');
const select = (label, name, options, value) => `<label>${label}<select name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
const accountSelect = (value, label = "Cuenta", name = "cuenta") => select(label, name, [["", "Sin cuenta"], ...db.cuentas.map((c) => [c.id, c.nombre])], value ?? db.cuentas[0]?.id ?? "");
const dateDefault = () => (today().startsWith(month) ? today() : month + "-01");
const dateField = (value, label = "Fecha") => field(label, "fecha", value ?? dateDefault(), 'type="date" required');
const two = (a, b) => `<div class="two">${a}${b}</div>`;

let onSubmit = null, opener = "";
function openForm(title, body, submit, ok = "Guardar") {
  onSubmit = submit;
  opener = keyOf(document.activeElement);
  $("#form").innerHTML = `<h2 id="dlg-title">${title}</h2>${body}<p class="error" role="alert"></p><div class="form-actions">${btn("close", "Cancelar")}<button class="btn primary">${ok}</button></div>`;
  $("#dlg").showModal();
}
function need(cond, msg) { if (!cond) throw new Error(msg); }
const amount = (v, allowNegative) => { const n = parseMoney(v); need(Number.isFinite(n) && (allowNegative || n > 0), "Escribe un importe válido, por ejemplo 125,50."); return n; };
const text = (v, msg = "Falta el nombre.") => { need(v && v.trim(), msg); return v.trim(); };
const date = (v) => { need(isDate(v), "Elige una fecha."); return v; };

function upsert(list, item, fields) {
  if (item) Object.assign(item, fields);
  else db[list].push({ id: uid(), ...fields });
}
/* tras guardar una venta o gasto de otro mes, se salta a ese mes para que se vea */
const goTo = (d) => { month = d.slice(0, 7); };

const forms = {
  ventas(x) {
    const names = [...new Set([...db.clientes.map((c) => c.nombre), ...db.ventas.map((v) => v.cliente)])].filter(Boolean);
    openForm(x ? "Editar venta" : "Nueva venta", field("Qué has vendido", "concepto", x?.concepto, "required") + two(amountField("Importe (€)", "importe", x?.importe), dateField(x?.fecha)) + field("Cliente (opcional)", "cliente", x?.cliente, 'list="names" autocomplete="off"') + `<datalist id="names">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>` + accountSelect(x?.cuenta, "Entra en la cuenta"),
      (d) => { const f = { concepto: text(d.get("concepto"), "Escribe qué has vendido."), cliente: d.get("cliente").trim(), importe: amount(d.get("importe")), fecha: date(d.get("fecha")), cuenta: d.get("cuenta") }; upsert("ventas", x, f); goTo(f.fecha); if (!x) party("¡Vendido!", ["💶", "🤑", "✨"]); });
  },
  movimientos(x, sign = x && x.importe < 0 ? -1 : 1) {
    if (x?.destino != null) return forms.traspaso(x);
    const word = x?.ajuste ? "ajuste" : sign < 0 ? "gasto" : "ingreso";
    openForm(`${x ? "Editar" : "Nuevo"} ${word}`, field("Concepto", "concepto", x?.concepto, "required") + two(amountField("Importe (€)", "importe", x ? Math.abs(x.importe) : null), dateField(x?.fecha)) + (sign < 0 && !x?.ajuste ? select("Categoría", "categoria", CATS.map((c) => [c, c]), x?.categoria || "Otros") : "") + accountSelect(x?.cuenta),
      (d) => { const f = { concepto: text(d.get("concepto"), "Falta el concepto."), importe: sign * amount(d.get("importe")), fecha: date(d.get("fecha")), cuenta: d.get("cuenta"), categoria: d.get("categoria") || "" }; upsert("movimientos", x, f); goTo(f.fecha); });
  },
  gasto() { forms.movimientos(null, -1); },
  ingreso() { forms.movimientos(null, 1); },
  traspaso(x) {
    openForm(x ? "Editar traspaso" : "Traspaso entre cuentas", accountSelect(x?.cuenta, "Desde", "cuenta") + accountSelect(x?.destino ?? db.cuentas[1]?.id, "Hacia", "destino") + two(amountField("Importe (€)", "importe", x?.importe), dateField(x?.fecha ?? today())),
      (d) => {
        need(d.get("cuenta") && d.get("destino"), "Elige las dos cuentas.");
        need(d.get("cuenta") !== d.get("destino"), "Elige dos cuentas distintas.");
        upsert("movimientos", x, { concepto: "Traspaso", cuenta: d.get("cuenta"), destino: d.get("destino"), importe: amount(d.get("importe")), fecha: date(d.get("fecha")) });
      });
  },
  clientes(x) {
    openForm(x ? "Editar cliente" : "Nuevo cliente mensual", field("Nombre", "nombre", x?.nombre, "required") + amountField("Cuota al mes (€)", "cuota", x?.cuota) + two(field("Cliente desde", "desde", x?.desde ?? month, 'type="month" required'), field("Último mes (si se da de baja)", "hasta", x?.hasta, 'type="month"')),
      (d) => {
        const desde = d.get("desde"), hasta = d.get("hasta");
        need(isMonth(desde), "Elige el mes de alta.");
        need(!hasta || (isMonth(hasta) && hasta >= desde), "El último mes no puede ser anterior al alta.");
        upsert("clientes", x, { nombre: text(d.get("nombre")), cuota: amount(d.get("cuota")), desde, hasta, pagos: x?.pagos ?? {} });
      });
  },
  cuentas(x) {
    openForm(x ? "Editar cuenta" : "Nueva cuenta", field("Nombre (banco, efectivo…)", "nombre", x?.nombre, "required") + amountField(x ? "Saldo actual (€)" : "Dinero que hay ahora (€)", "saldo", x ? balance(x) : null),
      (d) => {
        const saldo = amount(d.get("saldo"), true);
        upsert("cuentas", x, { nombre: text(d.get("nombre")), inicial: x ? x.inicial + saldo - balance(x) : saldo });
      });
  },
  habitos(x) {
    openForm(x ? "Editar hábito" : "Nuevo hábito", field("Hábito", "nombre", x?.nombre, "required") + field("Hora (opcional)", "hora", x?.hora, 'type="time"') + `<fieldset><legend>Días</legend><div class="days">${DAYS.map((l, i) => `<label><input type="checkbox" name="dias" value="${i}" ${!x || x.dias.includes(i) ? "checked" : ""} aria-label="${DAY_NAMES[i]}"><span>${l}</span></label>`).join("")}</div></fieldset>`,
      (d) => {
        const dias = d.getAll("dias").map(Number);
        need(dias.length, "Elige al menos un día.");
        upsert("habitos", x, { nombre: text(d.get("nombre")), hora: d.get("hora"), dias, hechos: x?.hechos ?? {} });
      });
  },
  huchas(x) {
    openForm(x ? "Editar hucha" : "Nueva hucha 🐷", field("Para qué ahorras", "nombre", x?.nombre, "required") + two(amountField("Objetivo (€)", "meta", x?.meta), select("Emoji", "emoji", ["🐷", "🏖️", "🚗", "🏍️", "🏠", "💻", "🎁", "🎸", "🐶", "🛟"].map((e) => [e, e]), x?.emoji ?? "🐷")),
      (d) => upsert("huchas", x, { nombre: text(d.get("nombre")), meta: amount(d.get("meta")), emoji: d.get("emoji"), llevas: x?.llevas ?? 0 }));
  },
  tareas(x) {
    openForm(x ? "Editar tarea" : "Nueva tarea", field("Tarea", "nombre", x?.nombre, "required") + two(field("Fecha límite (opcional)", "fecha", x?.fecha, 'type="date"'), select("Prioridad", "prioridad", [["normal", "Normal"], ["alta", "Alta"]], x?.prioridad ?? "normal")),
      (d) => upsert("tareas", x, { nombre: text(d.get("nombre"), "Escribe la tarea."), fecha: d.get("fecha"), prioridad: d.get("prioridad"), hecha: x?.hecha ?? false }));
  },
};

/* ---------- acciones ---------- */
/* Sello de goma y lluvia de emojis. Solo en momentos que merecen la pena. */
function party(stamp, emojis, count = 28) {
  const box = $("#party");
  if (stamp) {
    const s = document.createElement("b");
    s.className = "stamp";
    s.textContent = stamp;
    box.append(s);
    setTimeout(() => s.remove(), 1500);
  }
  navigator.vibrate?.(25);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < count; i++) {
    const e = document.createElement("span");
    e.textContent = emojis[i % emojis.length];
    e.style.left = Math.random() * 94 + "%";
    e.style.fontSize = 18 + Math.random() * 18 + "px";
    box.append(e);
    e.animate([{ transform: "translateY(-10vh) rotate(0deg)" }, { transform: `translateY(112vh) rotate(${Math.random() * 540 - 270}deg)` }],
      { duration: 1100 + Math.random() * 900, delay: Math.random() * 300, easing: "cubic-bezier(.4,.1,.7,1)", fill: "both" }).onfinish = () => e.remove();
  }
}
let undo = null, timer = 0;
function hideToast() { $("#toast").classList.remove("on"); clearTimeout(timer); }
function toast(message, canUndo = true) {
  const t = $("#toast");
  t.querySelector("span").textContent = message;
  t.classList.toggle("noundo", !canUndo);
  t.classList.add("on");
  clearTimeout(timer);
  timer = setTimeout(hideToast, 8000);
}
function removable(message, change) {
  const before = JSON.stringify(db);
  change(); save(); render();
  undo = before;
  if (canSave) toast(message);
}
function download(name, type, content) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/* evita que Excel ejecute como fórmula un texto que empiece por = + - @ */
const cell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
function remove(type, id) {
  const item = db[type].find((x) => x.id === id);
  if (!item) return;
  db[type] = db[type].filter((x) => x.id !== id);
  /* los cobros ya hechos siguen en las cuentas aunque se borre el cliente */
  if (type === "clientes") for (const [mes, p] of Object.entries(item.pagos)) db.movimientos.push({ id: uid(), concepto: `${item.nombre} (cuota de ${monthName(mes)})`, importe: p.importe, fecha: p.fecha, cuenta: p.cuenta || "", categoria: "" });
  if (type === "cuentas") for (const r of [...db.ventas, ...db.movimientos, ...db.clientes.flatMap((c) => Object.values(c.pagos))]) { if (r.cuenta === id) r.cuenta = ""; if (r.destino === id) r.destino = ""; }
}

const acts = {
  new: (d) => forms[d.type](null),
  edit: (d) => forms[d.type](db[d.type].find((x) => x.id === d.id)),
  del: (d) => removable("Borrado", () => remove(d.type, d.id)),
  cleardone: () => removable("Tareas hechas borradas", () => { db.tareas = db.tareas.filter((t) => !t.hecha); }),
  adjust: (d) => {
    const c = db.cuentas.find((x) => x.id === d.id), sign = Number(d.sign);
    openForm(`${sign > 0 ? "Meter dinero en" : "Sacar dinero de"} ${esc(c.nombre)}`, amountField("Importe (€)", "importe", null) + field("Motivo (opcional)", "concepto") + `<p class="hint">Cambia el saldo sin contar como venta ni gasto.</p>`,
      (f) => db.movimientos.push({ id: uid(), ajuste: true, cuenta: c.id, fecha: today(), concepto: f.get("concepto").trim() || (sign > 0 ? "Dinero añadido" : "Dinero retirado"), importe: sign * amount(f.get("importe")) }));
  },
  transfer: () => forms.traspaso(),
  feed: (d) => {
    const h = db.huchas.find((x) => x.id === d.id), sign = Number(d.sign);
    openForm(`${sign > 0 ? "Meter en" : "Sacar de"} ${esc(h.nombre)}`, amountField("Importe (€)", "importe", null),
      (f) => {
        const n = amount(f.get("importe"));
        need(sign > 0 || n <= h.llevas, `En la hucha solo hay ${money(h.llevas)}.`);
        const before = h.llevas;
        h.llevas += sign * n;
        if (before < h.meta && h.llevas >= h.meta) party("¡Conseguido!", ["🐷", "🎊", "🏆"]);
        else if (sign > 0) party("", ["🪙"], 10);
      });
  },
  oink: (d, el) => {
    el.classList.remove("wiggle"); void el.offsetWidth; el.classList.add("wiggle");
    party("", ["🪙", "🐷"], 8);
  },
  goal: () => openForm("Objetivo de ventas al mes", field("Importe (€). Déjalo vacío para quitarlo", "objetivo", db.meta.objetivo ? (db.meta.objetivo / 100).toFixed(2).replace(".", ",") : "", 'inputmode="decimal" placeholder="0,00"'),
    (f) => { db.meta.objetivo = f.get("objetivo").trim() ? amount(f.get("objetivo")) : 0; }),
  pay: (d) => {
    const c = db.clientes.find((x) => x.id === d.id), m = month;
    openForm(`Cobro de ${esc(c.nombre)}`, `<p class="hint">Cuota de ${monthName(m)}</p>` + two(amountField("Importe cobrado (€)", "importe", c.cuota), dateField(today(), "Fecha del cobro")) + accountSelect(undefined, "Entra en la cuenta"),
      (f) => { c.pagos[m] = { importe: amount(f.get("importe")), fecha: date(f.get("fecha")), cuenta: f.get("cuenta") }; party("Cobrado", ["💸", "💶"]); }, "Registrar cobro");
  },
  unpay: (d) => removable("Cobro anulado", () => { delete db.clientes.find((c) => c.id === d.id).pagos[d.mes]; }),
  task: (d) => { const t = db.tareas.find((x) => x.id === d.id); t.hecha = !t.hecha; save(); render(); if (t.hecha && db.tareas.every((x) => x.hecha)) party("¡Todo hecho!", ["✅", "😎", "🎉"]); },
  habit: (d) => { const h = db.habitos.find((x) => x.id === d.id); const on = !h.hechos[d.day]; on ? (h.hechos[d.day] = true) : delete h.hechos[d.day]; save(); render(); if (on && d.day === today() && habitsOn(new Date()).every((x) => x.hechos[d.day])) party("¡Día redondo!", ["🔥", "💪", "⭐"]); },
  month: (d) => { month = shiftMonth(month, Number(d.n)); query = ""; render(); },
  thismonth: () => { month = today().slice(0, 7); render(); },
  week: (d) => { week = addDays(week, Number(d.n)); render(); },
  thisweek: () => { week = monday(new Date()); render(); },
  filter: (d) => { taskFilter = d.f; render(); },
  close: () => $("#dlg").close(),
  more: () => $("#more").showModal(),
  closemore: () => $("#more").close(),
  install: async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent = null; render(); },
  undo: () => { if (!undo) return; db = clean(JSON.parse(undo)); save(); render(); },
  theme: () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    setTheme(dark ? "light" : "dark");
    try { localStorage.setItem(KEY + "-tema", document.documentElement.dataset.theme); } catch { /* solo dura esta visita */ }
  },
  export: () => { download(`mi-panel-${today()}.json`, "application/json", JSON.stringify(db, null, 2)); toast("Copia guardada en Descargas", false); },
  csv: () => download(`cuentas-${today()}.csv`, "text/csv;charset=utf-8", "\ufeff" + [["Fecha", "Concepto", "Tipo", "Cuenta", "Importe"].map(cell).join(";"),
    ...ledger().map((r) => [cell(r.fecha), cell(r.concepto), cell(r.detalle), cell(r.destino != null ? `${accName(r.cuenta) || ""} → ${accName(r.destino) || ""}` : accName(r.cuenta) || ""), (r.importe / 100).toFixed(2).replace(".", ",")].join(";"))].join("\r\n")),
  import: () => $("#file").click(),
};
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = t === "dark" ? "#121212" : "#ffffff";
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (e.target.id === "more" || e.target.closest("#more a, #more .options button")) $("#more").close();
  if (b) acts[b.dataset.act](b.dataset, b);
});
document.addEventListener("input", (e) => { if (e.target.id === "q") { query = e.target.value; filterRows(); } });
function showTip(e) {
  const f = e.target.closest?.("[data-tip]");
  if (f) $(".tip").textContent = f.dataset.tip;
}
for (const type of ["pointerover", "focusin", "click"]) document.addEventListener(type, showTip);
document.addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "quick") {
    const nombre = e.target.nombre.value.trim();
    if (!nombre) return;
    db.tareas.push({ id: uid(), nombre, fecha: "", prioridad: "normal", hecha: false });
    if (taskFilter === "hechas") taskFilter = "pendientes";
    save(); render(); $("#quickname").focus();
    return;
  }
  try { onSubmit(new FormData(e.target)); }
  catch (err) { e.target.querySelector(".error").textContent = err.message; return; }
  $("#dlg").close();
  save(); render();
  if (opener) $("#main").querySelector(opener)?.focus({ preventScroll: true });
});
$("#file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const next = clean(JSON.parse(await file.text()));
    removable("Copia restaurada", () => { db = next; });
  } catch { toast("Ese archivo no es una copia de este panel.", false); }
  e.target.value = "";
});
function route() {
  const h = location.hash.slice(1);
  if (h === "main") return;
  view = Object.hasOwn(SECTIONS, h) ? h : "resumen";
  query = "";
  for (const k in meters) delete meters[k];
  render();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
window.addEventListener("storage", (e) => { if (e.key === KEY) { db = emptyDb(); load(); undo = null; hideToast(); render(); } });
/* si la pestaña queda abierta de un día para otro, se actualiza al volver */
let seen = today();
document.addEventListener("visibilitychange", () => { if (!document.hidden && today() !== seen) { if (month === seen.slice(0, 7)) month = today().slice(0, 7); week = monday(new Date()); seen = today(); render(); } });

try { const t = localStorage.getItem(KEY + "-tema"); if (t === "dark" || t === "light") setTheme(t); } catch { /* sigue el tema del sistema */ }
load();
route();
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; render(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
/* pide al navegador que no borre los datos si le falta espacio */
navigator.storage?.persist?.().catch(() => {});
