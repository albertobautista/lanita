import Link from "next/link";
import { Fragment } from "react";
import { EmptyState, Kpi, MonthPicker, PageHeader, StatusPill } from "@/components/ui";
import { cardBackground } from "@/lib/catalogs";
import type { CalendarEvent } from "@/lib/finance";
import { money, moneyShort } from "@/lib/format";
import { getFinance, monthParam, type SearchParams } from "@/lib/page-helpers";
import { dateInPeriod, daysInMonth } from "@/lib/periods";

export const metadata = { title: "Calendario" };

const KINDS: Record<CalendarEvent["kind"], string> = {
  due: "Pago de tarjeta",
  cutoff: "Corte",
  installment_end: "Último mes",
  bill: "Cargo fijo",
  subscription: "Suscripción",
  income: "Ingreso",
  goal: "Meta",
  loan: "Préstamo",
  loan_in: "Te pagan",
};
/** One line icon per kind (24×24, stroked). */
const ICONS: Record<CalendarEvent["kind"], string> = {
  due: "M12 3v18M16.5 7.5c0-1.7-2-2.8-4.5-2.8S7.5 5.8 7.5 7.5s2 2.6 4.5 3.2 4.5 1.5 4.5 3.3-2 2.8-4.5 2.8-4.5-1.1-4.5-2.8",
  cutoff: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12",
  installment_end: "M5 12.5l4.5 4.5L19 7.5",
  bill: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  subscription: "M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3",
  income: "M12 3v12M7 10l5 5 5-5M4 20h16",
  goal: "M5 21V4M5 4h12l-2.5 4 2.5 4H5",
  loan: "M7 17 17 7M8 7h9v9",
  loan_in: "M17 7 7 17M16 17H7V8",
};
const Icon = ({ kind, size = 18 }: { kind: CalendarEvent["kind"]; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[kind]} />
  </svg>
);

/** The kind is already shown next to it, so drop the "Préstamo:"-style prefixes. */
const itemTitle = (e: CalendarEvent) => e.title.replace(/^(Meta|Préstamo|Te paga): /, "");

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** "Pago Oro" instead of "Pago de Oro": short enough for a calendar cell. */
const chipText = (e: CalendarEvent) => e.title.replace(/^(Pago|Corte) de /, "$1 ").replace(/^Terminas de pagar /, "Fin ").replace(/^Meta: /, "").replace(/^Préstamo: /, "").replace(/^Te paga: /, "Cobro ");

/** Kinds that move money this month, the same ones the totals at the top add up. */
const OUT: CalendarEvent["kind"][] = ["due", "bill", "subscription", "loan"];
const IN: CalendarEvent["kind"][] = ["income", "loan_in"];
const isIn = (e: CalendarEvent) => IN.includes(e.kind);

function weekday(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "");
}

function dayLabel(date: string) {
  const s = new Date(`${date}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default async function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  const f = await getFinance();
  const month = monthParam(await searchParams, f.current);
  const events = f.calendar(month);
  const byDate = new Map<string, CalendarEvent[]>();
  for (const e of events) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);

  // Monday-first grid: blanks before the 1st, then every day of the month.
  const first = new Date(`${month}-01T12:00:00`).getDay();
  const blanks = (first + 6) % 7;
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => dateInPeriod(month, i + 1));

  const sum = (kinds: CalendarEvent["kind"][], list = events) => list.filter((e) => kinds.includes(e.kind)).reduce((s, e) => s + (e.amount ?? 0), 0);
  const kindsInMonth = new Set(events.map((e) => e.kind));
  const dates = [...byDate.keys()];
  // On the current month, mark where "today" falls in the list when nothing happens that day.
  const todayGap = dates.includes(f.today) || !dates.length || f.today.slice(0, 7) !== month ? -1 : dates.findIndex((d) => d > f.today);
  const cardPayments = sum(["due"]);
  const fixed = sum(["bill", "subscription", "loan"]);
  const income = sum(["income", "loan_in"]);

  return (
    <>
      <PageHeader title="Calendario">
        <MonthPicker path="/calendar" month={month} />
      </PageHeader>

      <div className="kpis">
        <Kpi label="Pagos de tarjetas" value={money(cardPayments)} note="Para no generar intereses" />
        <Kpi label="Cargos fijos y suscripciones" value={money(fixed)} note={events.some((e) => e.kind === "loan") ? "Incluye pagos de préstamos" : "Lo que se cobra este mes"} />
        <Kpi label="Ingresos fijos" value={money(income)} tone={income > 0 ? "pos" : undefined} note={events.some((e) => e.kind === "loan_in") ? "Incluye lo que te pagan de préstamos" : "Sueldo y otros que se repiten"} />
      </div>

      <section className="panel">
        <div className="cal" role="grid" aria-label="Días del mes">
          {WEEKDAYS.map((w) => (
            <span key={w} className="cal-wd" role="columnheader">
              {w}
            </span>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <span key={`b${i}`} className="cal-day blank" aria-hidden="true" />
          ))}
          {days.map((date) => {
            const list = byDate.get(date) ?? [];
            const out = sum(OUT, list);
            const inc = sum(IN, list);
            const weekend = (blanks + Number(date.slice(8)) - 1) % 7 >= 5;
            const className = `cal-day${date === f.today ? " today" : ""}${date < f.today ? " past" : ""}${weekend ? " weekend" : ""}`;
            const body = (
              <>
                <span className="cal-n">{Number(date.slice(8))}</span>
                <span className="cal-chips">
                  {list.slice(0, 3).map((e, i) => (
                    <span key={i} className={`cal-chip k-${e.kind}`}>
                      {e.color ? <span className="cal-chip-card" style={{ background: cardBackground(e.color) }} /> : <Icon kind={e.kind} size={12} />}
                      <span className="cal-chip-t">{chipText(e)}</span>
                      {e.amount != null && OUT.concat(IN).includes(e.kind) && <span className="cal-chip-a">{moneyShort(e.amount)}</span>}
                    </span>
                  ))}
                  {list.length > 3 && <span className="cal-more">+{list.length - 3} más</span>}
                </span>
                <span className="cal-icons" aria-hidden="true">
                  {list.slice(0, 3).map((e, i) => (
                    <i key={i} className={`k-${e.kind}`}>
                      <Icon kind={e.kind} size={9} />
                    </i>
                  ))}
                  {list.length > 3 && <b>+{list.length - 3}</b>}
                </span>
                {(out > 0 || inc > 0) && (
                  <span className={`cal-sum${inc > out ? " pos" : ""}`} aria-hidden="true">
                    {inc > out ? `+${moneyShort(inc - out)}` : moneyShort(out - inc)}
                  </span>
                )}
              </>
            );
            return list.length ? (
              <a key={date} href={`#d-${date}`} className={className} role="gridcell" aria-label={`${dayLabel(date)}: ${list.map((e) => e.title).join(", ")}`}>
                {body}
              </a>
            ) : (
              <span key={date} className={className} role="gridcell">
                {body}
              </span>
            );
          })}
        </div>
        <div className="legend">
          {Object.entries(KINDS).filter(([kind]) => kindsInMonth.has(kind as CalendarEvent["kind"])).map(([kind, label]) => (
            <span key={kind}>
              <i className={`k-icon k-${kind}`}>
                <Icon kind={kind as CalendarEvent["kind"]} size={11} />
              </i>
              {label}
            </span>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Fechas del mes</h2>
        {events.length === 0 ? (
          <EmptyState title="Nada en este mes">
            <p>Aquí verás los cortes y pagos de tus tarjetas, tus cargos fijos, suscripciones y metas.</p>
          </EmptyState>
        ) : (
          <div className="agenda">
            {[...byDate.entries()].map(([date, list], idx) => {
              const past = date < f.today;
              return (
                <Fragment key={date}>
                  {idx === todayGap && (
                    <div className="agenda-now">
                      <span>Hoy</span> Nada programado
                    </div>
                  )}
                  <div id={`d-${date}`} className={`agenda-group${past ? " past" : ""}${date === f.today ? " today" : ""}`} aria-label={dayLabel(date)}>
                    <div className="agenda-date">
                      <b>{Number(date.slice(8))}</b>
                      <span>{date === f.today ? "Hoy" : weekday(date)}</span>
                    </div>
                    <div className="agenda-list">
                      {list.map((e, i) => (
                        <Link key={i} href={e.href} className={`agenda-item k-${e.kind}`}>
                          {e.color ? (
                            <span className="agenda-icon plastic" style={{ background: cardBackground(e.color) }}>
                              <span className="agenda-badge">
                                <Icon kind={e.kind} size={11} />
                              </span>
                            </span>
                          ) : (
                            <span className="agenda-icon">
                              <Icon kind={e.kind} />
                            </span>
                          )}
                          <span className="agenda-main">
                            <span className="agenda-title">{itemTitle(e)}</span>
                            <span className="agenda-detail">
                              <span className="kind">{KINDS[e.kind]}</span>
                              {e.detail && ` · ${e.detail}`}
                            </span>
                          </span>
                          <span className="agenda-side">
                            {e.amount != null && <span className={`amt num${isIn(e) ? " pos" : ""}`}>{isIn(e) ? `+${money(e.amount)}` : money(e.amount)}</span>}
                            {e.statement && e.statement.noInterestPayment > 0 && <StatusPill st={e.statement} />}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
