// Pure financial logic (no database, no React). Used on the server and by the simulator.
// Amounts in cents; period "YYYY-MM" = month in which the statement payment is due.

import type {
  Account, BankStatement, Budget, Card, CardPayment, Contribution, DueDate, Goal, Loan, LoanPayment, Purchase, Recurring, RecurringPrice,
  Transaction, Transfer,
} from "@/db/schema";
import { money, shortDate } from "./format";
import { addMonths, dateInPeriod, dayOf, daysBetween, monthsBetween, periodOf, periodRange } from "./periods";

export type Data = {
  accounts: Account[];
  cards: Card[];
  purchases: Purchase[];
  recurring: Recurring[];
  prices: RecurringPrice[];
  transactions: Transaction[];
  payments: CardPayment[];
  bankStatements: BankStatement[];
  dueDates: DueDate[];
  transfers: Transfer[];
  budgets: Budget[];
  goals: Goal[];
  contributions: Contribution[];
  loans: Loan[];
  loanPayments: LoanPayment[];
};

export const VAT = 0.16;

// ---------- loans ----------

export type LoanPlan = Pick<Loan, "amount" | "total" | "payments" | "paymentDay" | "firstPeriod">;

/** What has to be paid back: the agreed total (with interest) or, without it, the amount borrowed. */
export const loanTotal = (l: Pick<Loan, "amount" | "total">) => l.total ?? l.amount;

/** Equal monthly payments; the last one absorbs the rounding. Empty when the loan has no payment plan. */
export function loanSchedule(l: LoanPlan) {
  if (!l.payments || l.payments < 1 || !l.paymentDay || !l.firstPeriod) return [];
  const total = loanTotal(l);
  const each = Math.round(total / l.payments);
  return Array.from({ length: l.payments }, (_, i) => {
    const period = addMonths(l.firstPeriod!, i);
    return { number: i + 1, period, date: dateInPeriod(period, l.paymentDay!), amount: i === l.payments! - 1 ? total - each * (l.payments! - 1) : each };
  });
}

export type LoanInstallmentState = "paid" | "partial" | "overdue" | "upcoming";

/**
 * Where a loan stands on `today`. Payments cover the scheduled installments in order, whatever their date, so paying ahead
 * covers the next ones. `owed` is what is still missing of each installment.
 */
export function loanStatus(l: Loan, payments: Pick<LoanPayment, "loanId" | "amount">[], today: string) {
  const total = loanTotal(l);
  const paid = payments.filter((p) => p.loanId === l.id).reduce((s, p) => s + p.amount, 0);
  const remaining = Math.max(0, total - paid);
  let covered = paid;
  const installments = loanSchedule(l).map((x) => {
    const applied = Math.min(x.amount, Math.max(0, covered));
    covered -= x.amount;
    const owed = x.amount - applied;
    const state: LoanInstallmentState = owed === 0 ? "paid" : x.date < today ? "overdue" : applied > 0 ? "partial" : "upcoming";
    return { ...x, owed, state };
  });
  let next: { date: string; amount: number; days: number; number?: number } | null = null;
  const pending = installments.find((x) => x.owed > 0);
  if (remaining > 0) {
    if (pending) next = { date: pending.date, amount: pending.owed, days: daysBetween(today, pending.date), number: pending.number };
    else if (l.dueDate) next = { date: l.dueDate, amount: remaining, days: daysBetween(today, l.dueDate) };
  }
  const overdue = installments.length
    ? installments.filter((x) => x.state === "overdue").reduce((s, x) => s + x.owed, 0)
    : l.dueDate && l.dueDate < today ? remaining : 0;
  return {
    total, paid, remaining, interest: total - l.amount,
    pct: total > 0 ? Math.min(1, paid / total) : 1,
    done: remaining === 0,
    installments,
    paidCount: installments.filter((x) => x.state === "paid").length,
    next, overdue,
    /** Last scheduled payment, or the agreed due date. */
    endDate: installments.at(-1)?.date ?? l.dueDate,
  };
}

export type LoanStatus = ReturnType<typeof loanStatus>;

/** The card's cutoff and usual due days, plus the statements whose due date the bank moved. */
export type CardCycle = Pick<Card, "cutoffDay" | "dueDay"> & { dueDates?: Pick<DueDate, "period" | "dueDate">[] };

/** Period in which a purchase made on `date` is paid: the next cutoff and then its due date. */
export function paymentPeriod(c: CardCycle, date: string) {
  const closing = dayOf(date) <= c.cutoffDay ? periodOf(date) : addMonths(periodOf(date), 1);
  return c.dueDay > c.cutoffDay ? closing : addMonths(closing, 1);
}

export function dueDate(c: CardCycle, period: string) {
  return c.dueDates?.find((x) => x.period === period)?.dueDate ?? dateInPeriod(period, c.dueDay);
}

/** Cutoff date of the statement due in `period`. */
export function cutoffDate(c: CardCycle, period: string) {
  return dateInPeriod(c.dueDay > c.cutoffDay ? period : addMonths(period, -1), c.cutoffDay);
}

// ---------- installment purchases ----------

export type InstallmentState = "paid" | "billed" | "upcoming";

export type ScheduledPayment = { period: string; amount: number; principal: number; interest: number; settlement: boolean };

export type PurchasePlan = Pick<Purchase, "amount" | "months" | "date" | "annualRate" | "withVat" | "settledPeriod">;

export function monthlyRate(p: Pick<Purchase, "annualRate" | "withVat">) {
  return (p.annualRate / 10000 / 12) * (p.withVat ? 1 + VAT : 1);
}

/** Payment schedule of an installment purchase (with or without interest), cut short if paid off early. */
export function purchaseSchedule(p: PurchasePlan, c: CardCycle): ScheduledPayment[] {
  const n = Math.max(1, p.months);
  const start = paymentPeriod(c, p.date);
  const r = monthlyRate(p);
  const installment = r > 0 ? Math.round((p.amount * r) / (1 - Math.pow(1 + r, -n))) : Math.floor(p.amount / n);
  const payments: ScheduledPayment[] = [];
  let balance = p.amount;
  for (let k = 0; k < n; k++) {
    const period = addMonths(start, k);
    if (p.settledPeriod && period >= p.settledPeriod) {
      if (balance > 0) payments.push({ period: p.settledPeriod, amount: balance, principal: balance, interest: 0, settlement: true });
      return payments;
    }
    const interest = Math.round(balance * r);
    const principal = k === n - 1 ? balance : Math.min(balance, installment - interest);
    payments.push({ period, amount: principal + interest, principal, interest, settlement: false });
    balance -= principal;
  }
  return payments;
}

export function planSummary(p: PurchasePlan, c: CardCycle) {
  const schedule = purchaseSchedule(p, c);
  const installment = schedule.find((x) => !x.settlement)?.amount ?? 0;
  const total = schedule.reduce((s, x) => s + x.amount, 0);
  return {
    schedule,
    installment,
    start: schedule[0]?.period ?? paymentPeriod(c, p.date),
    end: schedule.at(-1)?.period ?? paymentPeriod(c, p.date),
    total,
    interest: total - p.amount,
  };
}

// ---------- automatic deferral ----------

export type DeferralRule = Pick<Card, "deferMinAmount" | "deferMonths" | "deferFromPeriod">;

/** Whether the card defers big purchases on its own, and the rule if so. */
export function deferralRule(c: DeferralRule) {
  if (!c.deferMinAmount || !c.deferMonths || c.deferMonths < 2) return null;
  return { min: c.deferMinAmount, months: c.deferMonths, from: c.deferFromPeriod ?? "" };
}

/**
 * Charges the bank defers: on cards with a rule, every expense of at least the minimum amount whose statement is due from
 * the rule's start on. At each cutoff those charges are added up and the total becomes one interest-free installment plan.
 */
export function deferredCharges(c: Card & DeferralRule, cycle: CardCycle, transactions: Transaction[]) {
  const rule = deferralRule(c);
  const byPeriod = new Map<string, Transaction[]>();
  if (!rule) return byPeriod;
  for (const t of transactions) {
    // A difference against the bank is already the statement's own figure, so the bank never defers it again.
    if (t.cardId !== c.id || t.type !== "expense" || t.source === "difference" || t.amount < rule.min) continue;
    const period = paymentPeriod(cycle, t.date);
    if (period < rule.from) continue;
    byPeriod.set(period, [...(byPeriod.get(period) ?? []), t]);
  }
  return byPeriod;
}

// ---------- recurring charges and subscriptions ----------

export function currentPrice(prices: RecurringPrice[], recurringId: string, period: string) {
  let best: RecurringPrice | undefined;
  for (const p of prices) if (p.recurringId === recurringId && p.startPeriod <= period && (!best || p.startPeriod > best.startPeriod)) best = p;
  return best?.amount ?? 0;
}

/** Amount the recurring charge generates in `period` (0 if not due that month, not started yet or canceled). */
export function chargeInPeriod(r: Recurring, prices: RecurringPrice[], period: string) {
  if (period < r.startPeriod || (r.endPeriod && period > r.endPeriod)) return 0;
  if (r.frequency === "yearly" && Number(period.slice(5)) !== (r.yearlyMonth ?? Number(r.startPeriod.slice(5)))) return 0;
  return currentPrice(prices, r.id, period);
}

/** Month whose price a list should show: the current one, the first month if it has not started yet, or the last month if it was canceled. */
export function displayPeriod(r: Recurring, period: string) {
  if (r.endPeriod && r.endPeriod < period) return r.endPeriod;
  return period < r.startPeriod ? r.startPeriod : period;
}

export function monthlyEquivalentCost(r: Recurring, prices: RecurringPrice[], period: string) {
  if (r.endPeriod && r.endPeriod < period) return 0;
  const price = currentPrice(prices, r.id, period < r.startPeriod ? r.startPeriod : period);
  return r.frequency === "yearly" ? Math.round(price / 12) : price;
}

/** A fixed bill paid by hand (not a subscription, not charged to a card): it waits to be marked as paid. */
export const paidByHand = (r: Pick<Recurring, "type" | "isSubscription" | "cardId">) => r.type === "expense" && !r.isSubscription && !r.cardId;

export function nextCharge(r: Recurring, prices: RecurringPrice[], today: string) {
  for (let i = 0; i < 24; i++) {
    const period = addMonths(periodOf(today), i);
    const amount = chargeInPeriod(r, prices, period);
    const date = dateInPeriod(period, r.day);
    if (amount > 0 && date >= today) return { date, amount };
  }
  return null;
}

/** Occurrences that should have been charged up to `today` and do not exist yet as transactions. */
export function pendingOccurrences(d: Pick<Data, "recurring" | "prices" | "transactions">, today: string) {
  const done = new Set(d.transactions.filter((t) => t.recurringId).map((t) => `${t.recurringId}|${t.period}`));
  const out: { recurring: Recurring; period: string; date: string; amount: number }[] = [];
  for (const r of d.recurring) {
    const last = r.endPeriod && r.endPeriod < periodOf(today) ? r.endPeriod : periodOf(today);
    for (let p = r.startPeriod; p <= last; p = addMonths(p, 1)) {
      const date = dateInPeriod(p, r.day);
      if (date > today || done.has(`${r.id}|${p}`)) continue;
      const amount = chargeInPeriod(r, d.prices, p);
      if (amount > 0) out.push({ recurring: r, period: p, date, amount });
    }
  }
  return out;
}

// ---------- main engine ----------

export type PaymentStatus = "no_charges" | "paid" | "advance" | "minimum" | "partial" | "overdue" | "due_soon" | "pending";

export type CardStatement = {
  period: string;
  cutoffDate: string;
  dueDate: string;
  installments: { purchase: Purchase; payment: ScheduledPayment }[];
  charges: Transaction[];
  /** Charges of this cutoff the bank deferred automatically (they are paid through the installments, not in full). */
  deferred: Transaction[];
  installmentsTotal: number;
  chargesTotal: number;
  previousBalance: number;
  /** What the app calculated from what was recorded. */
  calculated: number;
  /** Bank figures, if recorded. */
  bank: BankStatement | null;
  /** bank − calculated: expenses you forgot to record (positive) or that are extra (negative). */
  difference: number;
  /** What remains owed (or in your favor if negative) before payments; carried to the next month. */
  netCharges: number;
  /** Payment to avoid interest. */
  noInterestPayment: number;
  minimumPayment: number;
  estimatedInterest: number;
  paid: number;
  /** What is still owed to avoid interest after the payments made so far. */
  remaining: number;
  status: PaymentStatus;
  daysUntilDue: number;
};

export type CalendarEvent = {
  date: string;
  kind: "cutoff" | "due" | "installment_end" | "bill" | "subscription" | "income" | "goal" | "loan" | "loan_in";
  title: string;
  detail?: string;
  amount?: number;
  /** The card statement behind a card payment, for its status. */
  statement?: CardStatement;
  href: string;
  /** Card or goal color. */
  color?: string;
};

export type CashPurchase = Pick<Purchase, "amount" | "months" | "date" | "annualRate"> & { cardId: string | null };

export type CashFlowMonth = { period: string; start: number; income: number; expenses: number; cards: number; purchase: number; net: number; end: number };

export type CashFlow = {
  /** Debit and cash accounts today. */
  start: number;
  rows: CashFlowMonth[];
  /** Lowest balance along the way (today included). */
  lowest: number;
  /** What can be spent today without the balance dropping below zero in any month. */
  freeToSpend: number;
  /** First month from which the balance stays at or above zero; null if it never does within the projection. */
  positiveFrom: string | null;
  /** What can be put away every month from `positiveFrom` on, keeping the balance at or above zero. */
  monthlySaving: number;
};

export type Alert = {
  level: "critical" | "warning" | "info";
  kind: "card" | "cutoff" | "limit" | "budget" | "bill" | "subscription" | "loan" | "loan_in";
  /** What it is about: a card, a bill, a budget. */
  title: string;
  text: string;
  href: string;
  /** Money involved, when there is a payment to make. */
  amount?: number;
  /** Days until it is due (negative once it passed). */
  days?: number;
  /** Card color, to show its swatch. */
  color?: string;
  /** A fixed bill paid by hand that can be marked as paid from the alert: its recorded transaction, or the charge still to come. */
  pay?: { transactionId: string } | { recurringId: string; period: string };
};

type WidgetItem = { card: string; color: string; amount: number; date: string; days: number };
export type WidgetSummary = {
  today: string;
  period: string;
  /** "Te queda este mes", the same figure as the summary screen. */
  left: number;
  nextPayment: (WidgetItem & { overdue: boolean }) | null;
  /** What the statement carries so far, in `amount`. */
  nextCutoff: WidgetItem | null;
};

/** How many days ahead an upcoming cutoff shows in the alerts. */
const CUTOFF_NOTICE_DAYS = 7;
const dayCount = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

export class Finance {
  readonly today: string;
  readonly current: string;
  private statements = new Map<string, CardStatement>();
  private schedules = new Map<string, ScheduledPayment[]>();
  private cycles = new Map<string, CardCycle>();
  /** Installment plans the cards create on their own from big purchases (see `deferredCharges`). */
  readonly deferredPlans: Purchase[] = [];
  /** Charges of each deferred plan, by plan id. */
  readonly deferredBy = new Map<string, Transaction[]>();
  private deferredIds = new Set<string>();

  constructor(readonly d: Data, today: string) {
    this.today = today;
    this.current = periodOf(today);
    for (const c of d.cards) {
      const rule = deferralRule(c);
      if (!rule) continue;
      for (const [period, charges] of deferredCharges(c, this.cycle(c), d.transactions)) {
        const id = `deferred:${c.id}:${period}`;
        const categories = new Set(charges.map((t) => t.category));
        this.deferredPlans.push({
          id, cardId: c.id, description: `Compras diferidas a ${rule.months} MSI`,
          category: categories.size === 1 ? charges[0].category : "Varios",
          amount: charges.reduce((s, t) => s + t.amount, 0), months: rule.months,
          // Dated on the cutoff, so the first installment lands in the statement that carries the charges.
          date: cutoffDate(this.cycle(c), period), annualRate: 0, withVat: false, settledPeriod: null, isSample: c.isSample, createdAt: "",
        });
        this.deferredBy.set(id, charges);
        for (const t of charges) this.deferredIds.add(t.id);
      }
    }
  }

  /** Whether the card deferred this charge into installments. */
  isDeferred(t: Pick<Transaction, "id">) {
    return this.deferredIds.has(t.id);
  }

  /** Recorded installment purchases plus the plans cards create on their own. */
  allPurchases() {
    return this.deferredPlans.length ? [...this.d.purchases, ...this.deferredPlans] : this.d.purchases;
  }

  card(id: string | null | undefined) {
    return this.d.cards.find((c) => c.id === id);
  }
  account(id: string | null | undefined) {
    return this.d.accounts.find((a) => a.id === id);
  }

  /** The card's billing cycle, with the statements whose due date moved. */
  cycle(c: Card): CardCycle {
    let x = this.cycles.get(c.id);
    if (!x) {
      x = { cutoffDay: c.cutoffDay, dueDay: c.dueDay, dueDates: this.d.dueDates.filter((s) => s.cardId === c.id) };
      this.cycles.set(c.id, x);
    }
    return x;
  }

  schedule(p: Purchase) {
    let s = this.schedules.get(p.id);
    if (!s) {
      const c = this.card(p.cardId);
      s = c ? purchaseSchedule(p, this.cycle(c)) : [];
      this.schedules.set(p.id, s);
    }
    return s;
  }

  private firstPeriod(c: Card) {
    let first = this.current;
    for (const p of this.d.purchases) if (p.cardId === c.id) { const s = this.schedule(p)[0]?.period; if (s && s < first) first = s; }
    for (const t of this.d.transactions) if (t.cardId === c.id && t.type === "expense") { const s = paymentPeriod(this.cycle(c), t.date); if (s < first) first = s; }
    for (const p of this.d.payments) if (p.cardId === c.id && p.period < first) first = p.period;
    return first;
  }

  /** Earliest statement whose due date already passed with nothing paid, if any. */
  firstOverduePeriod(c: Card) {
    for (let p = this.firstPeriod(c); p <= this.current; p = addMonths(p, 1)) if (this.statement(c, p).status === "overdue") return p;
    return null;
  }

  /** Card statement for the payment due in `period`. */
  statement(c: Card, period: string): CardStatement {
    const key = `${c.id}|${period}`;
    const hit = this.statements.get(key);
    if (hit) return hit;

    const prev = period > this.firstPeriod(c) ? this.statement(c, addMonths(period, -1)) : null;
    // What was left unpaid (or in your favor, if negative) from the previous month. A statement not yet due can still
    // be paid in full, so it only carries over once its due date passes; until then each month shows just its own charges.
    const prevBalance = prev ? prev.netCharges - prev.paid : 0;
    const previousBalance = prev && (prevBalance < 0 || prev.daysUntilDue < 0) ? prevBalance : 0;

    const installments = this.allPurchases()
      .filter((p) => p.cardId === c.id)
      .flatMap((purchase) => this.schedule(purchase).filter((x) => x.period === period).map((payment) => ({ purchase, payment })));
    const cycleCharges = this.d.transactions.filter((t) => t.cardId === c.id && t.type === "expense" && paymentPeriod(this.cycle(c), t.date) === period);
    const charges = cycleCharges.filter((t) => !this.isDeferred(t));
    const deferred = cycleCharges.filter((t) => this.isDeferred(t));
    const installmentsTotal = installments.reduce((s, x) => s + x.payment.amount, 0);
    const chargesTotal = charges.reduce((s, t) => s + t.amount, 0);
    const calculatedNet = installmentsTotal + chargesTotal + previousBalance;
    const calculated = Math.max(0, calculatedNet);
    const bank = this.d.bankStatements.find((b) => b.cardId === c.id && b.period === period) ?? null;
    const netCharges = bank ? bank.noInterestPayment : calculatedNet;
    const noInterestPayment = Math.max(0, netCharges);
    const revolving = Math.max(0, noInterestPayment - installmentsTotal);
    const fixed = Math.max(Math.round((revolving * c.minPctBalance) / 10000), Math.round((c.creditLimit * c.minPctLimit) / 10000));
    const minimumPayment = bank?.minimumPayment ?? Math.min(noInterestPayment, installmentsTotal + fixed);
    const estimatedInterest = previousBalance > 0 ? Math.round((previousBalance * c.annualRate * (1 + VAT)) / 10000 / 12) : 0;
    const paid = this.d.payments.filter((p) => p.cardId === c.id && p.period === period).reduce((s, p) => s + p.amount, 0);
    const due = dueDate(this.cycle(c), period);
    const daysUntilDue = daysBetween(this.today, due);

    let status: PaymentStatus;
    if (noInterestPayment === 0) status = paid > 0 || previousBalance < 0 ? "paid" : "no_charges";
    else if (paid >= noInterestPayment) status = "paid";
    // A payment before the due date is an advance: the rest can still be paid without interest.
    else if (paid > 0 && daysUntilDue >= 0) status = "advance";
    else if (paid > 0 && paid >= minimumPayment) status = "minimum";
    else if (paid > 0) status = "partial";
    else if (daysUntilDue < 0) status = "overdue";
    else if (daysUntilDue <= 5) status = "due_soon";
    else status = "pending";

    const st: CardStatement = {
      period, cutoffDate: cutoffDate(this.cycle(c), period), dueDate: due, installments, charges, deferred, installmentsTotal, chargesTotal,
      previousBalance, calculated, bank, difference: bank ? bank.noInterestPayment - calculated : 0, netCharges, noInterestPayment, minimumPayment, estimatedInterest, paid, remaining: Math.max(0, noInterestPayment - paid), status, daysUntilDue,
    };
    this.statements.set(key, st);
    return st;
  }

  /** Credit used: recorded purchases and charges minus payments, plus interest already accrued. */
  used(c: Card) {
    const charges = this.d.transactions.filter((t) => t.cardId === c.id && t.type === "expense").reduce((s, t) => s + t.amount, 0);
    let purchases = 0;
    for (const p of this.d.purchases.filter((p) => p.cardId === c.id)) {
      purchases += p.amount + this.schedule(p).filter((x) => x.period <= this.current).reduce((s, x) => s + x.interest, 0);
    }
    const payments = this.d.payments.filter((p) => p.cardId === c.id).reduce((s, p) => s + p.amount, 0);
    // What the bank charged above or below what was recorded also takes (or frees) credit.
    const adjustments = this.d.bankStatements.filter((b) => b.cardId === c.id).reduce((s, b) => s + this.statement(c, b.period).difference, 0);
    return Math.max(0, charges + purchases + adjustments - payments);
  }

  available(c: Card) {
    return c.creditLimit - this.used(c);
  }

  purchaseStatus(p: Purchase) {
    const c = this.card(p.cardId);
    const schedule = this.schedule(p);
    // An installment counts as paid once its statement's due date has passed, or earlier if a payment covering that
    // statement was recorded. A credit balance carried from earlier months does not pay future installments ahead.
    const covered = schedule.filter((x) => {
      if (!c) return false;
      if (dueDate(this.cycle(c), x.period) < this.today) return true;
      const st = this.statement(c, x.period);
      return st.paid > 0 && st.paid >= st.noInterestPayment;
    });
    const plan = c ? planSummary(p, this.cycle(c)) : null;
    const remaining = schedule.filter((x) => !covered.includes(x)).reduce((s, x) => s + x.amount, 0);
    // Each installment as the bank sees it: paid, already on a statement waiting to be paid, or still to come.
    const installments = schedule.map((x) => {
      const due = c ? dueDate(this.cycle(c), x.period) : null;
      const cutoff = c ? cutoffDate(this.cycle(c), x.period) : null;
      const state: InstallmentState = covered.includes(x) ? "paid" : cutoff && cutoff <= this.today ? "billed" : "upcoming";
      return { ...x, state, dueDate: due, cutoffDate: cutoff };
    });
    return {
      card: c,
      schedule,
      installments,
      installment: plan?.installment ?? 0,
      start: plan?.start ?? this.current,
      end: plan?.end ?? this.current,
      total: plan?.total ?? p.amount,
      interest: plan?.interest ?? 0,
      months: p.settledPeriod ? schedule.length : p.months,
      paidCount: covered.length,
      // Banks number installments by statement: once a cutoff passes, its installment shows as "n of N" before it is paid.
      billedCount: c ? schedule.filter((x) => cutoffDate(this.cycle(c), x.period) <= this.today).length : covered.length,
      remaining,
      active: covered.length < schedule.length,
      settled: !!p.settledPeriod,
    };
  }

  /** Installments of purchases due in `period` (all cards, or one). */
  installmentsIn(period: string, cardId?: string) {
    let s = 0;
    for (const p of this.allPurchases()) if (!cardId || p.cardId === cardId) for (const x of this.schedule(p)) if (x.period === period) s += x.amount;
    return s;
  }

  /**
   * Installments month by month from the current period: the total, what each card adds, and the plans whose last
   * installment was the month before (the money that month frees up compared with the previous one).
   */
  installmentOutlook(months = 12) {
    const periods = periodRange(this.current, months);
    const rows = periods.map((period) => ({ period, total: 0, byCard: new Map<string, number>(), freed: [] as { purchase: Purchase; amount: number }[] }));
    const at = new Map(rows.map((r) => [r.period, r]));
    for (const p of this.allPurchases()) {
      const schedule = this.schedule(p);
      for (const x of schedule) {
        const r = at.get(x.period);
        if (!r) continue;
        r.total += x.amount;
        r.byCard.set(p.cardId, (r.byCard.get(p.cardId) ?? 0) + x.amount);
      }
      const last = schedule.at(-1);
      const after = last && at.get(addMonths(last.period, 1));
      if (last && after && after !== rows[0]) after.freed.push({ purchase: p, amount: last.amount });
    }
    return rows.map((r) => ({ ...r, freedTotal: r.freed.reduce((s, x) => s + x.amount, 0) }));
  }

  /** Month a transaction counts in: card expenses count when their statement is due, everything else on its date. */
  countingPeriod(t: Pick<Transaction, "type" | "date" | "cardId">) {
    const c = t.type === "expense" ? this.card(t.cardId) : undefined;
    return c ? paymentPeriod(this.cycle(c), t.date) : periodOf(t.date);
  }

  /** Recurring charges not yet recorded as transactions that count in `period` (projection). */
  projected(period: string) {
    const done = new Set(this.d.transactions.filter((t) => t.recurringId && t.period).map((t) => `${t.recurringId}|${t.period}`));
    const out: { recurring: Recurring; amount: number; date: string }[] = [];
    for (const r of this.d.recurring) {
      // A card charge is paid with its statement, up to two months after it is made.
      const charged = r.type === "expense" && this.card(r.cardId) ? [addMonths(period, -2), addMonths(period, -1), period] : [period];
      for (const p of charged) {
        const date = dateInPeriod(p, r.day);
        if (done.has(`${r.id}|${p}`) || date < this.today || this.countingPeriod({ type: r.type, date, cardId: r.cardId }) !== period) continue;
        const amount = chargeInPeriod(r, this.d.prices, p);
        if (amount > 0) out.push({ recurring: r, amount, date });
      }
    }
    return out;
  }

  monthSummary(period: string) {
    // Deferred charges are counted through their installments, like any purchase at months.
    const txs = this.d.transactions.filter((t) => this.countingPeriod(t) === period && !this.isDeferred(t));
    const proj = this.projected(period);
    const income = txs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const expenses = txs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const projectedIncome = proj.filter((x) => x.recurring.type === "income").reduce((s, x) => s + x.amount, 0);
    const projectedExpenses = proj.filter((x) => x.recurring.type === "expense").reduce((s, x) => s + x.amount, 0);
    const installments = this.installmentsIn(period);
    const byCategory = new Map<string, number>();
    for (const t of txs) if (t.type === "expense") byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + t.amount);
    const add = (category: string, amount: number) => byCategory.set(category, (byCategory.get(category) ?? 0) + amount);
    for (const p of this.allPurchases())
      for (const x of this.schedule(p)) {
        if (x.period !== period) continue;
        const parts = this.deferredBy.get(p.id);
        // A deferred plan mixes purchases: each installment is split among their categories.
        if (parts) for (const t of parts) add(t.category, Math.round((x.amount * t.amount) / p.amount));
        else add(p.category, x.amount);
      }
    return {
      income, expenses, installments, projectedIncome, projectedExpenses,
      total: expenses + installments,
      balance: income - expenses - installments,
      expectedBalance: income + projectedIncome - expenses - projectedExpenses - installments,
      byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
    };
  }

  accountBalance(a: Account) {
    let s = a.openingBalance;
    for (const t of this.d.transactions) if (t.accountId === a.id) s += t.type === "income" ? t.amount : -t.amount;
    for (const p of this.d.payments) if (p.accountId === a.id) s -= p.amount;
    for (const t of this.d.transfers) { if (t.fromAccountId === a.id) s -= t.amount; if (t.toAccountId === a.id) s += t.amount; }
    for (const c of this.d.contributions) if (c.accountId === a.id) s -= c.amount;
    // Borrowing brings money in and paying it back takes it out; lending is the other way round.
    const lent = new Set(this.d.loans.filter((l) => l.direction === "lent").map((l) => l.id));
    for (const l of this.d.loans) if (l.accountId === a.id) s += lent.has(l.id) ? -l.amount : l.amount;
    for (const p of this.d.loanPayments) if (p.accountId === a.id) s += lent.has(p.loanId) ? p.amount : -p.amount;
    return s;
  }

  /**
   * Money borrowed, in the order it is to be paid (the order the user set), or money lent (`"lent"`), by its next
   * collection. The ones already paid off go last.
   */
  loans(direction: Loan["direction"] = "borrowed") {
    return this.d.loans
      .filter((loan) => loan.direction === direction)
      .map((loan) => ({ loan, status: this.loanStatus(loan) }))
      .sort((a, b) =>
        Number(a.status.done) - Number(b.status.done) ||
        (direction === "lent" ? (a.status.next?.date ?? "9999").localeCompare(b.status.next?.date ?? "9999") : a.loan.position - b.loan.position) ||
        a.loan.createdAt.localeCompare(b.loan.createdAt),
      );
  }

  loanStatus(l: Loan) {
    return loanStatus(l, this.d.loanPayments, this.today);
  }

  /**
   * Loan payments still owed whose date falls in `period`; the current month also carries what is overdue. With `"lent"`,
   * what others are to pay back to you.
   */
  loanPaymentsIn(period: string, direction: Loan["direction"] = "borrowed") {
    let s = 0;
    for (const l of this.d.loans) {
      if (l.direction !== direction) continue;
      const st = this.loanStatus(l);
      if (st.done) continue;
      const when = (date: string) => (period === this.current ? periodOf(date) <= period : periodOf(date) === period);
      if (st.installments.length) s += st.installments.filter((x) => x.owed > 0 && when(x.date)).reduce((a, x) => a + x.owed, 0);
      else if (l.dueDate && when(l.dueDate)) s += st.remaining;
    }
    return s;
  }

  budgets(period: string) {
    const byCategory = new Map(this.monthSummary(period).byCategory);
    return this.d.budgets
      .map((b) => {
        const spent = byCategory.get(b.category) ?? 0;
        const pct = b.amount > 0 ? spent / b.amount : 0;
        return { budget: b, spent, remaining: b.amount - spent, pct, level: pct >= 1 ? "over" : pct >= 0.85 ? "warning" : "ok" } as const;
      })
      .sort((a, b) => b.pct - a.pct);
  }

  goalStatus(g: Goal) {
    const saved = this.d.contributions.filter((c) => c.goalId === g.id).reduce((s, c) => s + c.amount, 0);
    const remaining = Math.max(0, g.target - saved);
    const monthsLeft = g.targetDate ? Math.max(1, monthsBetween(this.current, periodOf(g.targetDate)) + 1) : null;
    return {
      saved, remaining, pct: g.target > 0 ? Math.min(1, saved / g.target) : 0,
      monthsLeft,
      perMonth: monthsLeft ? Math.ceil(remaining / monthsLeft) : null,
      overdue: !!g.targetDate && g.targetDate < this.today && remaining > 0,
    };
  }

  /** Which card to use today: the one that gives the most days to pay, with available credit. */
  bestCardToday() {
    return this.d.cards
      .map((c) => {
        const period = paymentPeriod(this.cycle(c), this.today);
        const due = dueDate(this.cycle(c), period);
        return { card: c, period, dueDate: due, days: daysBetween(this.today, due), available: this.available(c) };
      })
      .sort((a, b) => Number(b.available > 0) - Number(a.available > 0) || b.days - a.days);
  }

  /** Typical monthly income: active recurring income, or the average of the last 3 months. */
  typicalMonthlyIncome() {
    const fixed = this.d.recurring.filter((r) => r.type === "income").reduce((s, r) => s + monthlyEquivalentCost(r, this.d.prices, this.current), 0);
    if (fixed > 0) return fixed;
    const months = [1, 2, 3].map((i) => this.monthSummary(addMonths(this.current, -i)).income);
    return Math.round(months.reduce((a, b) => a + b, 0) / 3);
  }

  /** Every dated event that falls in the calendar month `month`, sorted by date. Titles are shown in the app, so they stay in Spanish. */
  calendar(month: string): CalendarEvent[] {
    const out: CalendarEvent[] = [];
    const inMonth = (date: string) => periodOf(date) === month;
    // A statement's cutoff can fall in the month before its period, and a moved due date can cross into a neighbor month.
    const periods = [addMonths(month, -1), month, addMonths(month, 1), addMonths(month, 2)];
    for (const c of this.d.cards) {
      for (const period of periods) {
        const st = this.statement(c, period);
        const href = `/cards/${c.id}?month=${period}`;
        if (inMonth(st.cutoffDate)) {
          out.push({ date: st.cutoffDate, kind: "cutoff", title: `Corte de ${c.name}`, detail: `Cierra el estado de cuenta que pagas el ${shortDate(st.dueDate)}`, href, color: c.color });
        }
        if (inMonth(st.dueDate)) {
          const parts = [st.installments.length ? `${st.installments.length} ${st.installments.length === 1 ? "mensualidad" : "mensualidades"}` : "", st.charges.length ? `${st.charges.length} ${st.charges.length === 1 ? "compra" : "compras"} de contado` : ""].filter(Boolean);
          out.push({
            date: st.dueDate, kind: "due", title: `Pago de ${c.name}`, amount: st.noInterestPayment, statement: st, href, color: c.color,
            detail: `${parts.length ? `Incluye ${parts.join(" y ")}` : "Sin cargos"}${this.cycle(c).dueDates?.some((x) => x.period === period) ? " · el banco movió la fecha" : ""}`,
          });
        }
        // The last installment of each purchase, on the due date of the statement that carries it.
        for (const { purchase, payment } of st.installments) {
          if (!inMonth(st.dueDate) || this.schedule(purchase).at(-1) !== payment) continue;
          out.push({ date: st.dueDate, kind: "installment_end", title: `Terminas de pagar ${purchase.description}`, detail: payment.settlement ? `Liquidación con ${c.name}` : `Última mensualidad con ${c.name}`, amount: payment.amount, href: "/installments", color: c.color });
        }
      }
    }
    for (const r of this.d.recurring) {
      const amount = chargeInPeriod(r, this.d.prices, month);
      if (amount <= 0) continue;
      const via = r.cardId ? this.card(r.cardId)?.name : this.account(r.accountId)?.name;
      const kind = r.type === "income" ? "income" : r.isSubscription ? "subscription" : "bill";
      const verb = r.type === "income" ? "Llega a" : r.cardId ? "Se carga a" : "Se paga con";
      out.push({ date: dateInPeriod(month, r.day), kind, title: r.description, detail: via ? `${verb} ${via}` : undefined, amount, href: "/subscriptions" });
    }
    for (const g of this.d.goals) {
      if (!g.targetDate || !inMonth(g.targetDate)) continue;
      const s = this.goalStatus(g);
      out.push({ date: g.targetDate, kind: "goal", title: `Meta: ${g.name}`, detail: s.remaining > 0 ? `Te faltan ${money(s.remaining)}` : "Ya la completaste", amount: g.target, href: "/goals", color: g.color });
    }
    for (const l of this.d.loans) {
      const st = this.loanStatus(l);
      const n = st.installments.length;
      const lent = l.direction === "lent";
      const base = lent
        ? { kind: "loan_in" as const, title: `Te paga: ${l.lender || l.name}`, href: "/loans?view=lent" }
        : { kind: "loan" as const, title: `Préstamo: ${l.name}`, href: "/loans" };
      for (const x of st.installments) {
        if (!inMonth(x.date)) continue;
        const missing = lent ? `falta que te pague ${money(x.owed)}` : `te faltan ${money(x.owed)}`;
        const detail = `Pago ${x.number} de ${n}${x.state === "paid" ? (lent ? " · cobrado" : " · pagado") : x.state === "partial" ? ` · ${missing}` : ""}`;
        out.push({ ...base, date: x.date, detail, amount: x.amount });
      }
      if (!n && l.dueDate && inMonth(l.dueDate)) {
        const detail = st.done
          ? (lent ? "Ya te pagó" : "Ya lo pagaste")
          : lent ? `Fecha acordada para que te pague · falta ${money(st.remaining)}` : `Fecha para terminar de pagar · te faltan ${money(st.remaining)}`;
        out.push({ ...base, date: l.dueDate, detail, amount: st.remaining || st.total });
      }
    }
    const order: Record<CalendarEvent["kind"], number> = { due: 0, loan: 1, cutoff: 2, installment_end: 3, bill: 4, subscription: 5, income: 6, loan_in: 7, goal: 8 };
    return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
  }

  // Alert texts are shown in the app, so they stay in Spanish.
  alerts(): Alert[] {
    const out: Alert[] = [];
    for (const c of this.d.cards) {
      for (const period of [addMonths(this.current, -1), this.current, addMonths(this.current, 1)]) {
        const st = this.statement(c, period);
        const href = `/cards/${c.id}?month=${period}`;
        const day = Number(st.dueDate.slice(8));
        const card = { kind: "card" as const, title: c.name, color: c.color, href, amount: st.remaining, days: st.daysUntilDue };
        if (st.status === "overdue") out.push({ ...card, level: "critical", text: `El pago de ${shortPeriodLabel(period)} venció hace ${dayCount(-st.daysUntilDue)}` });
        if (st.status === "due_soon") out.push({ ...card, level: "warning", text: `Paga ${st.daysUntilDue === 0 ? "hoy" : `antes del ${day}`} para no generar intereses` });
        if (st.status === "advance" && st.daysUntilDue <= 5) {
          out.push({ ...card, level: "warning", text: `Ya pagaste ${money(st.paid)}; te faltan ${money(st.remaining)} ${st.daysUntilDue === 0 ? "hoy" : `antes del ${day}`} para no generar intereses` });
        }
      }
      // Next cutoff within a week: a heads-up of what the statement carries so far, so big purchases can wait a few days.
      const next = [this.current, addMonths(this.current, 1), addMonths(this.current, 2)]
        .map((period) => this.statement(c, period))
        .find((st) => st.cutoffDate >= this.today);
      if (next) {
        const days = daysBetween(this.today, next.cutoffDate);
        if (days <= CUTOFF_NOTICE_DAYS) {
          const total = next.chargesTotal + next.installmentsTotal;
          const when = days === 0 ? "Corta hoy" : days === 1 ? "Corta mañana" : `Corta el ${Number(next.cutoffDate.slice(8))}`;
          out.push({
            kind: "cutoff", level: "info", title: c.name, color: c.color, href: `/cards/${c.id}?month=${next.period}`, days,
            text: `${when}; llevas ${money(total)} en este corte`,
          });
        }
      }
      const u = c.creditLimit > 0 ? this.used(c) / c.creditLimit : 0;
      if (u >= 0.9) out.push({ kind: "limit", level: "warning", title: c.name, color: c.color, text: `Usas el ${Math.round(u * 100)} % de tu límite`, href: "/cards" });
    }
    for (const b of this.budgets(this.current)) {
      const title = `Presupuesto de ${b.budget.category}`;
      if (b.level === "over") out.push({ kind: "budget", level: "warning", title, text: b.spent > b.budget.amount ? `Te pasaste por ${money(b.spent - b.budget.amount)}` : "Ya usaste todo", href: "/budgets" });
      else if (b.level === "warning") out.push({ kind: "budget", level: "info", title, text: `Llevas el ${Math.round(b.pct * 100)} %`, href: "/budgets" });
    }
    const recorded = new Set(this.d.transactions.filter((t) => t.recurringId && t.period).map((t) => `${t.recurringId}|${t.period}`));
    for (const r of this.d.recurring.filter((r) => r.type === "expense")) {
      if (paidByHand(r)) {
        // Past charges not marked as paid stay until they are; today's one is still on time.
        for (const t of this.d.transactions.filter((t) => t.recurringId === r.id && t.awaitingPayment && t.date <= this.today)) {
          const days = daysBetween(this.today, t.date);
          const text = days === 0 ? "Paga hoy" : `Venció el ${shortDate(t.date)}; ¿ya lo pagaste?`;
          out.push({ kind: "bill", level: days < 0 ? "critical" : "warning", title: r.description, href: "/subscriptions", amount: t.amount, days, text, pay: { transactionId: t.id } });
        }
      }
      const next = nextCharge(r, this.d.prices, this.today);
      if (!next || recorded.has(`${r.id}|${periodOf(next.date)}`)) continue;
      const days = daysBetween(this.today, next.date);
      const day = Number(next.date.slice(8));
      const base = { title: r.description, href: "/subscriptions", amount: next.amount, days };
      // Fixed bills are warned like a card payment; subscriptions charge themselves, so a short notice is enough.
      if (r.isSubscription) {
        if (days <= 3) out.push({ ...base, kind: "subscription", level: "info", text: `Se cobra el ${day}` });
      } else if (days <= 5) {
        const pay = paidByHand(r) ? { recurringId: r.id, period: periodOf(next.date) } : undefined;
        out.push({ ...base, kind: "bill", level: "warning", text: `${r.cardId ? "Se cobra" : "Paga"} el ${day}`, pay });
      }
    }
    for (const { loan, status } of this.loans()) {
      if (status.done || !status.next) continue;
      const base = { kind: "loan" as const, title: loan.name, href: "/loans" };
      if (status.overdue > 0) {
        const days = status.next.days;
        out.push({ ...base, level: "critical", amount: status.overdue, days, text: `Tienes ${money(status.overdue)} atrasados${days < 0 ? ` desde hace ${dayCount(-days)}` : ""}` });
      } else if (status.next.days <= 5) {
        const day = Number(status.next.date.slice(8));
        out.push({ ...base, level: "warning", amount: status.next.amount, days: status.next.days, text: `Paga ${status.next.days === 0 ? "hoy" : `el ${day}`}${status.next.number ? ` (pago ${status.next.number} de ${status.installments.length})` : ""}` });
      }
    }
    // Money lent: a reminder to collect, never critical (it is not a debt of yours).
    for (const { loan, status } of this.loans("lent")) {
      if (status.done || !status.next) continue;
      const base = { kind: "loan_in" as const, title: loan.lender || loan.name, href: "/loans?view=lent" };
      const days = status.next.days;
      if (status.overdue > 0) {
        out.push({ ...base, level: "warning", amount: status.overdue, days, text: `Te debe ${money(status.overdue)} atrasados${days < 0 ? ` desde hace ${dayCount(-days)}` : ""}` });
      } else if (days <= 3) {
        const day = Number(status.next.date.slice(8));
        out.push({ ...base, level: "info", amount: status.next.amount, days, text: `Te paga ${days === 0 ? "hoy" : `el ${day}`}${status.next.number ? ` (pago ${status.next.number} de ${status.installments.length})` : ""}` });
      }
    }
    const order = { critical: 0, warning: 1, info: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level] || (a.days ?? 99) - (b.days ?? 99));
  }

  /**
   * The few figures the iPhone widget shows: what is left this month, the next card payment still owed
   * (an overdue one first) and the next cutoff. Amounts in cents; `days` counts from today.
   */
  widgetSummary(): WidgetSummary {
    const payments = this.d.cards.flatMap((c) =>
      [addMonths(this.current, -1), this.current, addMonths(this.current, 1)]
        .map((period) => this.statement(c, period))
        .filter((st) => st.remaining > 0)
        .map((st) => ({ card: c.name, color: c.color, amount: st.remaining, date: st.dueDate, days: st.daysUntilDue, overdue: st.status === "overdue" })),
    );
    const cutoffs = this.d.cards.flatMap((c) => {
      const st = [this.current, addMonths(this.current, 1), addMonths(this.current, 2)].map((p) => this.statement(c, p)).find((x) => x.cutoffDate >= this.today);
      return st ? [{ card: c.name, color: c.color, amount: st.chargesTotal + st.installmentsTotal, date: st.cutoffDate, days: daysBetween(this.today, st.cutoffDate) }] : [];
    });
    const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
    return {
      today: this.today,
      period: this.current,
      left: this.monthSummary(this.current).expectedBalance,
      nextPayment: payments.sort(byDate)[0] ?? null,
      nextCutoff: cutoffs.sort(byDate)[0] ?? null,
    };
  }

  /** Money in debit and cash accounts today (savings accounts are counted apart, as money already put away). */
  cashToday() {
    return this.d.accounts.filter((a) => a.type !== "savings").reduce((s, a) => s + this.accountBalance(a), 0);
  }

  /** Money already put away: savings accounts plus what was set aside for goals. */
  savedToday() {
    const accounts = this.d.accounts.filter((a) => a.type === "savings").reduce((s, a) => s + this.accountBalance(a), 0);
    return accounts + this.d.contributions.reduce((s, c) => s + c.amount, 0);
  }

  /**
   * Usual spending that is neither a recurring charge nor an installment (groceries, gas, eating out), averaged over the
   * last 3 months by the month it is paid. The projection only knows what is recorded, so this fills in the rest.
   */
  typicalVariableSpending() {
    const months = [1, 2, 3].map((i) => addMonths(this.current, -i));
    const total = this.d.transactions
      .filter((t) => t.type === "expense" && !t.recurringId && months.includes(this.countingPeriod(t)))
      .reduce((s, t) => s + t.amount, 0);
    return Math.round(total / 3);
  }

  /**
   * Month-by-month cash projection, starting from what is in the debit and cash accounts today.
   * The current month only adds what is still to come (pending income and bills, card payments still owed); later months
   * add their whole income, fixed bills, card statements (paid in full) and `variable` spending. An optional purchase can
   * be added to see how it changes the path.
   */
  cashFlow({ months = 12, variable = 0, purchase }: { months?: number; variable?: number; purchase?: CashPurchase } = {}): CashFlow {
    const extra = new Map<string, number>();
    if (purchase) {
      const c = this.card(purchase.cardId);
      if (c) for (const x of purchaseSchedule({ ...purchase, withVat: true, settledPeriod: null }, this.cycle(c))) extra.set(x.period, (extra.get(x.period) ?? 0) + x.amount);
      else extra.set(periodOf(purchase.date), purchase.amount);
    }
    // Recorded movements of a later month that do not touch an account (those are already in today's balance) or a card.
    const recorded = (type: Transaction["type"], period: string, i: number) =>
      i === 0 ? 0 : this.d.transactions.filter((t) => t.type === type && !t.accountId && !this.card(t.cardId) && this.countingPeriod(t) === period).reduce((s, t) => s + t.amount, 0);
    const start = this.cashToday();
    let balance = start;
    const rows = periodRange(this.current, months).map((period, i) => {
      const proj = this.projected(period);
      const onCard = (r: Recurring) => !!this.card(r.cardId);
      const income =
        proj.filter((x) => x.recurring.type === "income").reduce((s, x) => s + x.amount, 0) +
        recorded("income", period, i) +
        this.loanPaymentsIn(period, "lent");
      const expenses =
        proj.filter((x) => x.recurring.type === "expense" && !onCard(x.recurring)).reduce((s, x) => s + x.amount, 0) +
        recorded("expense", period, i) +
        this.loanPaymentsIn(period) +
        (i === 0 ? 0 : variable);
      // This month: what is still owed on each card (including any overdue balance). Later months: each statement in full.
      const cards =
        proj.filter((x) => x.recurring.type === "expense" && onCard(x.recurring)).reduce((s, x) => s + x.amount, 0) +
        this.d.cards.reduce((s, c) => {
          const st = this.statement(c, period);
          // A payment already made toward a later statement already left the accounts.
          return s + (i === 0 ? st.remaining : Math.max(0, st.installmentsTotal + st.chargesTotal - st.paid));
        }, 0);
      const purchaseAmount = extra.get(period) ?? 0;
      const net = income - expenses - cards - purchaseAmount;
      const row = { period, start: balance, income, expenses, cards, purchase: purchaseAmount, net, end: balance + net };
      balance = row.end;
      return row;
    });

    const lowest = Math.min(start, ...rows.map((r) => r.end));
    // The month from which the balance stays at or above zero until the end of the projection.
    let from = rows.length;
    while (from > 0 && rows[from - 1].end >= 0) from--;
    const positiveFrom = from < rows.length ? rows[from].period : null;
    // The most you can put away every month from then on out of what each month leaves, without spending the money you
    // already had and without the balance dropping below zero.
    let monthlySaving = 0;
    if (from < rows.length) {
      const base = Math.max(0, rows[from].start);
      monthlySaving = Infinity;
      for (let k = from; k < rows.length; k++) monthlySaving = Math.min(monthlySaving, Math.floor((rows[k].end - base) / (k - from + 1)));
      monthlySaving = Math.max(0, monthlySaving);
    }
    return { start, rows, lowest, freeToSpend: Math.max(0, lowest), positiveFrom, monthlySaving };
  }

  /** Whether a purchase keeps the balance at or above zero every month, and if not, the first month it would. */
  canAfford(purchase: CashPurchase, { months = 12, variable = 0 } = {}) {
    const flow = this.cashFlow({ months, variable, purchase });
    let fitsFrom: string | null = null;
    if (flow.lowest >= 0) fitsFrom = this.current;
    else {
      for (let k = 1; k < months; k++) {
        const period = addMonths(this.current, k);
        const later = this.cashFlow({ months: months + k, variable, purchase: { ...purchase, date: dateInPeriod(period, dayOf(purchase.date)) } });
        if (later.lowest >= 0) { fitsFrom = period; break; }
      }
    }
    return { flow, affordable: flow.lowest >= 0, shortBy: Math.max(0, -flow.lowest), fitsFrom };
  }

  /** Simulates a new purchase: how the next months' payments and the available credit change. */
  simulate(purchase: PurchasePlan & { cardId: string }, months = 12) {
    const c = this.card(purchase.cardId);
    if (!c) return null;
    const plan = planSummary(purchase, this.cycle(c));
    const rows = periodRange(this.current, months).map((period) => {
      // Future months assume each statement gets paid in full, so unpaid balances are not carried forever.
      const before = this.d.cards.reduce((s, x) => {
        const st = this.statement(x, period);
        return s + (period > this.current ? st.installmentsTotal + st.chargesTotal : st.noInterestPayment);
      }, 0);
      const extra = plan.schedule.filter((x) => x.period === period).reduce((s, x) => s + x.amount, 0);
      const fixed = this.d.recurring.filter((r) => r.type === "expense" && !r.cardId).reduce((s, r) => s + chargeInPeriod(r, this.d.prices, period), 0);
      return { period, before, extra, after: before + extra, fixed };
    });
    const availableBefore = this.available(c);
    return {
      plan,
      rows,
      card: c,
      availableBefore,
      availableAfter: availableBefore - purchase.amount,
      income: this.typicalMonthlyIncome(),
      peakAfter: Math.max(...rows.map((r) => r.after + r.fixed)),
    };
  }
}

export function shortPeriodLabel(period: string) {
  const [y, m] = period.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("es-MX", { month: "short", year: "numeric" }).replace(".", "");
}

/**
 * Payments that settle, in full and in order, every statement of a card that is past due with nothing paid.
 * For when you start using the app with months you already paid at the bank but never recorded.
 */
export function overduePayments(d: Data, today: string, cardId: string) {
  const out: { cardId: string; period: string; amount: number; date: string }[] = [];
  for (let i = 0; i < 240; i++) {
    const f = new Finance({ ...d, payments: [...d.payments, ...out.map((p, k) => ({ ...p, id: `new-${k}`, accountId: null, notes: "", isSample: false, createdAt: today }))] }, today);
    const c = f.card(cardId);
    const period = c && f.firstOverduePeriod(c);
    if (!c || !period) break;
    const st = f.statement(c, period);
    out.push({ cardId, period, amount: st.noInterestPayment - st.paid, date: st.dueDate });
  }
  return out;
}
