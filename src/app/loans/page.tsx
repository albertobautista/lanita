import Link from "next/link";
import { deleteLoan, deleteLoanPayment, moveLoan, payLoan, saveLoan } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { ActionForm } from "@/components/ActionForm";
import { Dialog } from "@/components/Dialog";
import { RowMenu } from "@/components/RowMenu";
import { LoanFields } from "@/components/forms";
import { AccountField, EmptyState, Field, Kpi, MoneyField, PageHeader, ProgressBar } from "@/components/ui";
import type { Account, Loan, LoanPayment } from "@/db/schema";
import type { LoanStatus } from "@/lib/finance";
import { longDate, money, pct, shortDate, toPesos } from "@/lib/format";
import { getFinance, param, type SearchParams } from "@/lib/page-helpers";

export const metadata = { title: "Préstamos" };

const dayCount = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

/** "Atrasado", "Hoy", "En 3 días"… for the next payment. */
function NextPill({ s, lent }: { s: LoanStatus; lent: boolean }) {
  if (s.done) return <span className="pill good">{lent ? "Cobrado" : "Pagado"}</span>;
  if (s.overdue > 0) return <span className={`pill ${lent ? "warn" : "bad"}`}>Atrasado</span>;
  if (!s.next) return <span className="pill neutral">Sin fecha</span>;
  const d = s.next.days;
  if (d === 0) return <span className="pill warn">{lent ? "Te paga hoy" : "Pagas hoy"}</span>;
  if (d <= 5) return <span className="pill warn">En {dayCount(d)}</span>;
  return <span className="pill neutral">{shortDate(s.next.date)}</span>;
}

function nextText(s: LoanStatus, lent: boolean) {
  if (s.done) return lent ? "Ya te lo pagó todo" : "Ya lo terminaste de pagar";
  const since = s.next ? ` desde el ${shortDate(s.next.date)}` : "";
  if (s.overdue > 0) return lent ? `Te debe ${money(s.overdue)} atrasados${since}` : `Tienes ${money(s.overdue)} atrasados${since}`;
  if (!s.next) return lent ? "Sin fecha: te paga cuando pueda" : "Sin fecha: págalo cuando puedas";
  const n = s.next.number ? ` · pago ${s.next.number} de ${s.installments.length}` : lent ? " · fecha acordada" : " · fecha para terminar de pagar";
  return `${lent ? "Siguiente cobro" : "Siguiente"}: ${money(s.next.amount)} el ${shortDate(s.next.date)}${n}`;
}

function Progress({ s }: { s: LoanStatus }) {
  if (!s.installments.length || s.installments.length > 24) return <ProgressBar value={s.pct} />;
  return (
    <div className="segbar" role="img" aria-label={`${s.paidCount} de ${s.installments.length} pagos hechos`}>
      {s.installments.map((x) => (
        <i key={x.number} className={x.state} />
      ))}
    </div>
  );
}

function Schedule({ s, lent }: { s: LoanStatus; lent: boolean }) {
  const focus = s.installments.findIndex((x) => x.owed > 0);
  return (
    <details className="plan">
      <summary>{lent ? "Calendario de cobros" : "Calendario de pagos"}</summary>
      <ol className="plan-steps">
        {s.installments.map((x, i) => (
          <li key={x.number} className={`plan-step ${x.state}${i === focus ? " focus" : ""}`}>
            <span className="plan-mark" aria-hidden>
              {x.state === "paid" ? "✓" : x.number}
            </span>
            <span className="plan-text">
              <span className="plan-title">
                {x.number} de {s.installments.length} · {shortDate(x.date)}
              </span>
              <span className="plan-sub">
                {x.state === "paid"
                  ? lent ? "Cobrado" : "Pagado"
                  : x.state === "overdue"
                    ? `Atrasado · ${lent ? "falta que te pague" : "te faltan"} ${money(x.owed)}`
                    : x.state === "partial"
                      ? `${lent ? "Te abonó" : "Abonaste"} una parte · ${lent ? "falta" : "te faltan"} ${money(x.owed)}`
                      : "Por venir"}
              </span>
            </span>
            <span className="plan-amount num">{money(x.amount)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function LoanCard({ loan, s, rank, count, history, accounts, today, f }: {
  loan: Loan; s: LoanStatus; rank: number | null; count: number; history: LoanPayment[]; accounts: Account[]; today: string;
  f: { account: (id: string | null) => Account | undefined };
}) {
  const lent = loan.direction === "lent";
  // What to suggest in "Registrar pago": what is overdue, the next installment, or the whole balance.
  const suggested = s.overdue > 0 ? s.overdue : s.next?.amount ?? s.remaining;
  return (
    <section className="panel">
      <div className={`loan-head${rank == null ? " unranked" : ""}`}>
        {rank != null && <span className="loan-rank" aria-label={`Lugar ${rank} en el orden de pago`}>{rank}</span>}
        <div>
          <h2 style={{ margin: 0 }}>{loan.name}</h2>
          <p className="small muted" style={{ margin: 0 }}>
            {[loan.lender, `${lent ? "prestado" : "recibido"} el ${longDate(loan.date)}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <NextPill s={s} lent={lent} />
      </div>

      <div className="row between">
        <span className="num" style={{ fontSize: 22 }}>{money(s.remaining)}</span>
        <span className="muted small">
          {lent ? "te ha pagado" : "pagado"} {money(s.paid)} de {money(s.total)} · {pct(s.pct)}
        </span>
      </div>
      <Progress s={s} />
      <p className="small muted" style={{ margin: 0 }}>
        {nextText(s, lent)}
        {s.interest > 0 && ` · ${money(s.interest)} de intereses${lent ? " a tu favor" : ""}`}
        {loan.notes && ` · ${loan.notes}`}
      </p>

      <div className="row between">
        {!s.done ? (
          <Dialog trigger={lent ? "Registrar cobro" : "Registrar pago"} title={lent ? `${loan.lender || loan.name} te pagó` : `Pago de ${loan.name}`} className="btn primary sm">
            <ActionForm action={payLoan}>
              <input type="hidden" name="loanId" value={loan.id} />
              <div className="fields2">
                <MoneyField label="Monto" name="amount" value={toPesos(Math.min(suggested, s.remaining))} />
                <Field label="Fecha">
                  <input name="date" type="date" defaultValue={today} required />
                </Field>
              </div>
              <AccountField accounts={accounts} label={lent ? "Llegó a la cuenta (opcional)" : "Desde la cuenta (opcional)"} />
              <p className="hint">
                {lent ? "Los abonos cubren las mensualidades en orden: si te paga de más, se adelanta la siguiente." : "Los pagos cubren las mensualidades en orden: si pagas de más, se adelanta la siguiente."}
              </p>
            </ActionForm>
          </Dialog>
        ) : (
          <span />
        )}
        <span className="row">
          {rank != null && count > 1 && (
            <span className="loan-move">
              {rank > 1 && (
                <ActionButton action={moveLoan.bind(null, loan.id, "up")} className="btn ghost sm">
                  <span aria-label="Pagar antes" title="Pagar antes">↑</span>
                </ActionButton>
              )}
              {rank < count && (
                <ActionButton action={moveLoan.bind(null, loan.id, "down")} className="btn ghost sm">
                  <span aria-label="Pagar después" title="Pagar después">↓</span>
                </ActionButton>
              )}
            </span>
          )}
          <RowMenu label={loan.name}>
            <Dialog trigger="Editar" title={`Editar ${loan.name}`} className="menuitem">
              <ActionForm action={saveLoan} resetOnSuccess={false}>
                <LoanFields loan={loan} accounts={accounts} today={today} />
              </ActionForm>
            </Dialog>
            <ActionButton action={deleteLoan.bind(null, loan.id)} confirm={`¿Borrar ${loan.name} y sus pagos?`} className="menuitem danger">
              Borrar
            </ActionButton>
          </RowMenu>
        </span>
      </div>

      {s.installments.length > 0 && <Schedule s={s} lent={lent} />}
      {history.length > 0 && (
        <details className="plan">
          <summary>
            {lent ? "Pagos recibidos" : "Pagos hechos"} ({history.length})
          </summary>
          <div className="list">
            {history.map((p) => (
              <div className="item" key={p.id}>
                <span className="small">
                  {longDate(p.date)}
                  {p.accountId && ` · ${f.account(p.accountId)?.name}`}
                </span>
                <span className="row">
                  <span className="num">{money(p.amount)}</span>
                  <ActionButton action={deleteLoanPayment.bind(null, p.id)} confirm="¿Borrar este pago?" className="btn ghost sm danger">
                    Borrar
                  </ActionButton>
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

const VIEWS = [
  ["borrowed", "Me prestaron"],
  ["lent", "Yo presté"],
] as const;

export default async function LoansPage({ searchParams }: { searchParams: SearchParams }) {
  const [f, sp] = await Promise.all([getFinance(), searchParams]);
  const view: Loan["direction"] = param(sp, "view") === "lent" ? "lent" : "borrowed";
  const lent = view === "lent";
  const { accounts, loanPayments } = f.d;
  const all = f.loans(view);
  const active = all.filter((x) => !x.status.done);
  const done = all.filter((x) => x.status.done);
  const owed = active.reduce((s, x) => s + x.status.remaining, 0);
  const overdue = active.reduce((s, x) => s + x.status.overdue, 0);
  const thisMonth = f.loanPaymentsIn(f.current, view);
  const paidSoFar = all.reduce((s, x) => s + x.status.paid, 0);
  const historyOf = (id: string) => loanPayments.filter((p) => p.loanId === id).sort((a, b) => b.date.localeCompare(a.date));
  const account = (id: string | null) => f.account(id);
  const card = (x: (typeof all)[number], rank: number | null, count: number) => (
    <LoanCard key={x.loan.id} loan={x.loan} s={x.status} rank={rank} count={count} history={historyOf(x.loan.id)} accounts={accounts} today={f.today} f={{ account }} />
  );
  const newLabel = lent ? "Nuevo préstamo que di" : "Nuevo préstamo";
  const loansCount = (n: number) => `${n} ${n === 1 ? "préstamo" : "préstamos"}`;

  return (
    <>
      <PageHeader title="Préstamos">
        <Dialog trigger={newLabel} title={newLabel} className="btn primary">
          <ActionForm action={saveLoan}>
            <LoanFields direction={view} accounts={accounts} today={f.today} />
          </ActionForm>
        </Dialog>
      </PageHeader>

      <div className="seg" role="group" aria-label="Tipo de préstamo" style={{ width: "fit-content" }}>
        {VIEWS.map(([value, label]) => (
          <Link
            key={value}
            href={value === "lent" ? "/loans?view=lent" : "/loans"}
            className="btn ghost sm"
            aria-pressed={view === value}
            style={view === value ? { background: "var(--accent-soft)", color: "var(--accent)" } : undefined}
          >
            {label}
          </Link>
        ))}
      </div>

      {all.length === 0 ? (
        <section className="panel">
          {lent ? (
            <EmptyState title="No has prestado dinero">
              <p>Anota lo que le prestas a alguien, cuánto te va a pagar y cuándo. Lanita lleva la cuenta de cada abono y te recuerda cuándo te toca cobrar.</p>
            </EmptyState>
          ) : (
            <EmptyState title="Sin préstamos">
              <p>Anota lo que te prestan (un familiar, un amigo o el banco), cómo lo vas a pagar y en qué orden. Lanita te avisa de cada pago.</p>
            </EmptyState>
          )}
        </section>
      ) : (
        <>
          <div className="kpis">
            {lent ? (
              <>
                <Kpi label="Te deben en total" value={money(owed)} tone={owed > 0 ? "pos" : undefined} note={`${loansCount(active.length)} por cobrar`} />
                <Kpi label="Por cobrar este mes" value={money(thisMonth)} note={overdue > 0 ? `Incluye ${money(overdue)} atrasados` : "Pagos que te tocan este mes"} />
                <Kpi label="Ya te pagaron" value={money(paidSoFar)} note="En todo lo que has prestado" />
              </>
            ) : (
              <>
                <Kpi label="Debes en total" value={money(owed)} tone={owed > 0 ? "neg" : undefined} note={`${loansCount(active.length)} por pagar`} />
                <Kpi label="Por pagar este mes" value={money(thisMonth)} note={overdue > 0 ? `Incluye ${money(overdue)} atrasados` : "Pagos que caen este mes"} />
                <Kpi label="Ya pagaste" value={money(paidSoFar)} note="En todos tus préstamos" />
              </>
            )}
          </div>

          {active.length > 0 && (
            <>
              <div className="row between">
                <h2 style={{ margin: 0 }}>{lent ? "Por cobrar" : "Orden de pago"}</h2>
                {!lent && active.length > 1 && <span className="small muted">Usa las flechas para decidir cuál liquidas primero</span>}
              </div>
              <div className="grid2" style={{ alignItems: "start" }}>
                {active.map((x, i) => (lent ? card(x, null, 0) : card(x, i + 1, active.length)))}
              </div>
            </>
          )}

          {done.length > 0 && (
            <details className="panel">
              <summary>
                {lent ? "Cobrados" : "Pagados"} ({done.length})
              </summary>
              <div className="grid2" style={{ alignItems: "start" }}>
                {done.map((x) => card(x, null, 0))}
              </div>
            </details>
          )}
        </>
      )}
    </>
  );
}
