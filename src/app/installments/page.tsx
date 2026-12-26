import Link from "next/link";
import { deletePurchase, savePurchase, settlePurchase, undoSettlement } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { ActionForm } from "@/components/ActionForm";
import { Dialog } from "@/components/Dialog";
import { RowMenu } from "@/components/RowMenu";
import { PurchaseFields } from "@/components/forms";
import { EmptyState, Field, Kpi, PageHeader, ProgressBar } from "@/components/ui";
import type { CSSProperties } from "react";
import type { Card, Purchase } from "@/db/schema";
import { cardBackground, cardInk } from "@/lib/catalogs";
import type { Finance } from "@/lib/finance";
import { longDate, money, monthName, shortDate, shortMonth, shortMonthYear } from "@/lib/format";
import { getFinance } from "@/lib/page-helpers";
import { addMonths } from "@/lib/periods";

export const metadata = { title: "Meses sin intereses" };

export default async function InstallmentsPage() {
  const f = await getFinance();
  const { cards } = f.d;
  const rows = f.allPurchases().map((p) => ({ p, s: f.purchaseStatus(p) })).sort((a, b) => b.p.date.localeCompare(a.p.date));
  // Active plans that end soonest first: those are the ones about to free up money.
  const active = rows.filter((r) => r.s.active).sort((a, b) => a.s.end.localeCompare(b.s.end) || b.p.date.localeCompare(a.p.date));
  const finished = rows.filter((r) => !r.s.active);
  const pending = active.reduce((s, r) => s + r.s.remaining, 0);

  return (
    <>
      <PageHeader title="Compras a meses">
        {cards.length > 0 && (
          <Dialog trigger="Agregar compra" title="Nueva compra a meses" className="btn primary">
            <ActionForm action={savePurchase}>
              <PurchaseFields cards={cards} today={f.today} />
            </ActionForm>
          </Dialog>
        )}
      </PageHeader>

      {cards.length === 0 ? (
        <section className="panel">
          <EmptyState title="Primero agrega una tarjeta">
            <Link href="/cards">Ir a tarjetas</Link>
          </EmptyState>
        </section>
      ) : (
        <>
          <div className="kpis">
            <Kpi label="Este mes pagas" value={money(f.installmentsIn(f.current))} />
            <Kpi label="El próximo mes" value={money(f.installmentsIn(addMonths(f.current, 1)))} />
            <Kpi label="Te falta pagar" value={money(pending)} note={`${active.length} compra${active.length === 1 ? "" : "s"} activa${active.length === 1 ? "" : "s"}`} />
          </div>

          <InstallmentOutlook f={f} />

          {active.length === 0 ? (
            <section className="panel">
              <p className="muted">No tienes compras a meses activas.</p>
            </section>
          ) : (
            byCard(active, cards).map(({ card, rows: cardRows }) => (
              <section className="panel" key={card.id}>
                <div className="row between">
                  <h2 className="row">
                    <span className="swatch" style={{ background: cardBackground(card.color), width: 30, height: 20, borderRadius: 4, display: "inline-block" }} />
                    {card.name}
                  </h2>
                  <span className="small muted">
                    Este mes <b className="num">{money(f.installmentsIn(f.current, card.id))}</b> · Falta{" "}
                    <b className="num">{money(cardRows.reduce((s, r) => s + r.s.remaining, 0))}</b>
                  </span>
                </div>
                <PurchaseTable rows={cardRows} f={f} />
              </section>
            ))
          )}

          {finished.length > 0 && (
            <section className="panel">
              <details className="finished">
                <summary>
                  <h2>Terminadas</h2>
                  <span className="pill neutral">{finished.length}</span>
                </summary>
                {byCard(finished, cards).map(({ card, rows: cardRows }) => (
                  <div key={card.id} style={{ display: "grid", gap: 8, marginTop: 12 }}>
                    <h3 className="row">
                      <span className="dot" style={{ background: card.color }} />
                      {card.name}
                    </h3>
                    <PurchaseTable rows={cardRows} f={f} />
                  </div>
                ))}
              </details>
            </section>
          )}
        </>
      )}
    </>
  );
}

type Row = { p: Purchase; s: ReturnType<Finance["purchaseStatus"]> };

/** Groups purchases by card, in the same order as the cards list. */
function byCard(rows: Row[], cards: Card[]) {
  return cards.map((card) => ({ card, rows: rows.filter((r) => r.p.cardId === card.id) })).filter((g) => g.rows.length > 0);
}

function PurchaseTable({ rows, f }: { rows: Row[]; f: Finance }) {
  return (
    <div className="tablewrap">
      <table className="stack fixed msi">
        {/* Same column widths in every card group so the tables line up. */}
        <colgroup>
          <col style={{ width: "36%" }} />
          <col style={{ width: "13%" }} />
          <col style={{ width: "29%" }} />
          <col style={{ width: "14%" }} />
          <col style={{ width: "8%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>Compra</th>
            <th className="r">Mensualidad</th>
            <th>Avance</th>
            <th className="r">Falta</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ p, s }) => (
            <tr key={p.id}>
              <td className="c-name">
                <div className="msi-name">
                  <b>{p.description}</b>
                  <EndingPill s={s} />
                </div>
                <div className="small muted">
                  {money(p.amount)} a {p.months} meses{p.annualRate > 0 && ` · ${p.annualRate / 100} % anual`} · {f.deferredBy.has(p.id) ? `corte del ${longDate(p.date)}` : longDate(p.date)}
                </div>
                {s.interest > 0 && (
                  <div className="small muted">
                    Pagas <b className="num">{money(s.interest)}</b> de intereses en total ({money(s.total)} en lugar de {money(p.amount)})
                  </div>
                )}
                {f.deferredBy.has(p.id) && (
                  <details>
                    <summary>
                      {f.deferredBy.get(p.id)!.length} compra{f.deferredBy.get(p.id)!.length === 1 ? "" : "s"} diferida{f.deferredBy.get(p.id)!.length === 1 ? "" : "s"} en automático
                    </summary>
                    <table>
                      <tbody>
                        {f.deferredBy.get(p.id)!.map((t) => (
                          <tr key={t.id}>
                            <td>
                              {t.description || t.category} · {shortDate(t.date)}
                            </td>
                            <td className="r num">{money(t.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
                <div className="wide-only">
                  <InstallmentCalendar s={s} />
                </div>
              </td>
              <td className="r num c-installment" data-label="Mensualidad">
                {money(s.installment)}
              </td>
              <td className="c-progress" style={{ minWidth: 120 }}>
                <SegmentedProgress s={s} />
                <span className="small muted">
                  {s.paidCount} de {s.months} pagadas · termina {shortMonthYear(s.end)}
                </span>
                {s.settled && <span className="pill good">Liquidada</span>}
              </td>
              <td className="r num c-left" data-label="Falta">
                {money(s.remaining)}
              </td>
              <td className="r c-menu">
                {f.deferredBy.has(p.id) ? (
                  <span className="small muted" title="La tarjeta las difiere sola. Para cambiarlas edita las compras en Ingresos y gastos o la regla de la tarjeta.">
                    Auto
                  </span>
                ) : (
                <RowMenu label={p.description}>
                  <Dialog trigger="Editar" title={`Editar ${p.description}`} className="menuitem">
                    <ActionForm action={savePurchase} resetOnSuccess={false}>
                      <PurchaseFields cards={f.d.cards} purchase={p} today={f.today} />
                    </ActionForm>
                  </Dialog>
                  {s.settled ? (
                    <ActionButton action={undoSettlement.bind(null, p.id)} className="menuitem">
                      Deshacer liquidación
                    </ActionButton>
                  ) : (
                    s.active && (
                      <Dialog trigger="Liquidar" title={`Liquidar ${p.description}`} className="menuitem">
                        <ActionForm action={settlePurchase} submitLabel="Liquidar">
                          <input type="hidden" name="id" value={p.id} />
                          <Field label="¿En qué estado de cuenta pagas el resto?">
                            <input name="period" type="month" defaultValue={f.current} required />
                          </Field>
                          <p className="hint">El saldo que falta se suma completo a ese estado de cuenta y ya no hay más mensualidades.</p>
                        </ActionForm>
                      </Dialog>
                    )
                  )}
                  <ActionButton action={deletePurchase.bind(null, p.id)} confirm={`¿Borrar la compra ${p.description}?`} className="menuitem danger">
                    Borrar
                  </ActionButton>
                </RowMenu>
                )}
              </td>
              {/* On phones the calendar goes last, after the figures. */}
              <td className="narrow-only c-plan">
                <InstallmentCalendar s={s} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Status = Row["s"];

/** 5,508.18 pesos (in cents) → "5.5k", short enough for twelve columns on a phone. */
const thousands = (cents: number) => (cents >= 100_000 ? `${(cents / 100_000).toLocaleString("es-MX", { maximumFractionDigits: 1 })}k` : String(Math.round(cents / 100)));
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A card's color for the chart: very dark cards (black, graphite) would vanish on the dark theme, so they get a color that follows it. */
function chartColor(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 48 ? `var(--chart-dark, ${color})` : color;
}

/** Flags plans about to end: one installment left, or two. */
function EndingPill({ s }: { s: Status }) {
  if (!s.active) return null;
  const left = s.installments.filter((x) => x.state !== "paid").length;
  if (left === 1) return <span className="pill good">Última mensualidad</span>;
  if (left === 2) return <span className="pill neutral">Quedan 2</span>;
  return null;
}

/** Installments over the next 12 months, stacked by card, and the months when a plan ends and frees up money. */
function InstallmentOutlook({ f }: { f: Finance }) {
  const rows = f.installmentOutlook(12);
  const max = Math.max(...rows.map((r) => r.total));
  if (max <= 0) return null;
  const frees = rows.filter((r) => r.freedTotal > 0);
  // Only the cards that show up in the chart get a legend entry.
  const shown = f.d.cards.filter((c) => rows.some((r) => r.byCard.get(c.id)));
  return (
    <section className="panel">
      <h2>¿Cuándo me libero?</h2>
      <p className="small muted">
        Lo que pagas de mensualidades cada mes, por tarjeta<span className="outlook-unit">, en miles de pesos</span>.
      </p>
      <div className="outlook" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((r) => {
          const tip = `${shortMonthYear(r.period)}: ${money(r.total)}${r.freedTotal > 0 ? ` · liberas ${money(r.freedTotal)}` : ""}`;
          return (
            <div key={r.period} className={`outlook-col${r.period === f.current ? " now" : ""}`} title={tip} aria-label={tip}>
              <span className="outlook-v num">{r.total > 0 ? thousands(r.total) : "—"}</span>
              <span className="outlook-plot">
                <span className="outlook-stack" style={{ height: `${(r.total / max) * 100}%` }}>
                  {f.d.cards
                    .filter((c) => r.byCard.get(c.id))
                    .map((c) => (
                      <i key={c.id} style={{ flexGrow: r.byCard.get(c.id), background: chartColor(c.color) }} />
                    ))}
                </span>
              </span>
              <span className="outlook-m">
                {shortMonth(r.period)}
                <i className="outlook-free" aria-hidden style={r.freedTotal > 0 ? undefined : { visibility: "hidden" }} />
              </span>
            </div>
          );
        })}
      </div>
      {shown.length > 1 && (
        <ul className="outlook-legend" aria-label="Tarjetas">
          {shown.map((c) => (
            <li key={c.id}>
              <i style={{ background: chartColor(c.color) }} aria-hidden />
              {c.name}
            </li>
          ))}
        </ul>
      )}
      {frees.length > 0 && (
        <ul className="outlook-list">
          {frees.slice(0, 4).map((r) => (
            <li key={r.period}>
              <span className="outlook-free" aria-hidden />
              <span className="outlook-item">
                <span className="outlook-item-head">
                  <span>
                    En <b>{capitalize(monthName(r.period))}</b> liberas
                  </span>
                  <b className="num">{money(r.freedTotal)}</b>
                </span>
                <span className="outlook-item-sub small muted">Termina {r.freed.map((x) => x.purchase.description).join(", ")}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One segment per installment: paid filled, on a statement half-filled, still to come empty. */
function SegmentedProgress({ s }: { s: Status }) {
  // Long plans would turn into hairlines; a plain bar reads better there.
  if (s.installments.length > 24) return <ProgressBar value={s.months ? s.paidCount / s.months : 0} color={s.card?.color} />;
  return (
    <div className="segbar" role="img" aria-label={`${s.paidCount} de ${s.months} mensualidades pagadas`} style={{ "--plan": s.card?.color } as CSSProperties}>
      {s.installments.map((x) => (
        <i key={x.period} className={x.state} />
      ))}
    </div>
  );
}

/** The month-by-month plan, as a timeline: what is paid, what to pay now and what is still to come. */
function InstallmentCalendar({ s }: { s: Status }) {
  // The installment that needs attention: the one on a statement, or else the next one to be charged.
  const focus = s.installments.findIndex((x) => x.state === "billed") >= 0 ? s.installments.findIndex((x) => x.state === "billed") : s.installments.findIndex((x) => x.state === "upcoming");
  const next = focus >= 0 ? s.installments[focus] : null;
  return (
    <details className="plan">
      <summary>
        {/* On phones the label goes away and the next payment is the line to tap. */}
        <span className="plan-label">Calendario</span>
        {next ? (
          <span className="plan-next">
            {next.state === "billed" ? `Por pagar la ${focus + 1} de ${s.months}:` : "Siguiente:"} <b className="num">{money(next.amount)}</b>
            {next.state === "billed" && next.dueDate ? ` el ${shortDate(next.dueDate)}` : ` en ${shortMonthYear(next.period)}`}
          </span>
        ) : (
          <span className="plan-next">Todo pagado</span>
        )}
      </summary>
      <ol className="plan-steps" style={{ "--plan": s.card?.color, "--plan-ink": s.card ? cardInk(s.card.color) : undefined } as CSSProperties}>
        {s.installments.map((x, i) => (
          <li key={x.period} className={`plan-step ${x.state}${i === focus ? " focus" : ""}`}>
            <span className="plan-mark" aria-hidden>
              {x.state === "paid" ? "✓" : x.settlement ? "L" : i + 1}
            </span>
            <span className="plan-text">
              <span className="plan-title">
                {x.settlement ? "Liquidación" : `${i + 1} de ${s.months}`} · <span style={{ textTransform: "capitalize" }}>{shortMonthYear(x.period)}</span>
              </span>
              <span className="plan-sub">
                {x.state === "paid"
                  ? "Pagada"
                  : x.state === "billed"
                    ? `Ya en tu estado de cuenta${x.dueDate ? ` · vence ${shortDate(x.dueDate)}` : ""}`
                    : x.cutoffDate
                      ? `Se carga en el corte del ${shortDate(x.cutoffDate)}`
                      : "Por venir"}
                {x.interest > 0 && ` · incluye ${money(x.interest)} de interés`}
              </span>
            </span>
            <span className="plan-amount num">{money(x.amount)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
