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
                      <span className="cal-chip-t">{chipText(e)}</span>
                      {e.amount != null && OUT.concat(IN).includes(e.kind) && <span className="cal-chip-a">{moneyShort(e.amount)}</span>}
                    </span>
                  ))}
                  {list.length > 3 && <span className="cal-more">+{list.length - 3} más</span>}
                </span>
                <span className="cal-dots" aria-hidden="true">
                  {list.slice(0, 4).map((e, i) => (
                    <i key={i} className={`k-${e.kind}`} />
                  ))}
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
              <i className={`dot k-${kind}`} />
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
                        <div key={i} className="agenda-row">
                          {e.color ? <span className="swatch" style={{ background: cardBackground(e.color) }} /> : <span className={`swatch k-${e.kind}`} />}
                          <div className="agenda-main">
                            <Link href={e.href}>
                              <b>{e.title}</b>
                            </Link>
                            <div className="small muted">
                              <span className={`kind k-${e.kind}`}>{KINDS[e.kind]}</span>
                              {e.detail && ` · ${e.detail}`}
                            </div>
                            {e.statement && e.statement.noInterestPayment > 0 && <StatusPill st={e.statement} />}
                          </div>
                          {e.amount != null && <span className={`amt num${isIn(e) ? " pos" : ""}`}>{isIn(e) ? `+${money(e.amount)}` : money(e.amount)}</span>}
                        </div>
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
