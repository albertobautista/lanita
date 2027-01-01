import { describe, expect, it } from "vitest";
import type { Account, Card, CardPayment, Loan, Purchase, Recurring, RecurringPrice, Transaction } from "@/db/schema";
import { chargeInPeriod, currentPrice, displayPeriod, Finance, loanSchedule, loanStatus, nextCharge, overduePayments, paidByHand, paymentPeriod, pendingOccurrences, purchaseSchedule, type Data } from "./finance";
import { addMonths, todayISO } from "./periods";

const base = { isSample: false, createdAt: "2026-01-01" };
const card = (x: Partial<Card> = {}): Card => ({
  id: "t1", name: "Oro", bank: "", last4: "", creditLimit: 5_000_000, cutoffDay: 5, dueDay: 25, color: "#000",
  minPctBalance: 150, minPctLimit: 125, annualRate: 0, deferMinAmount: null, deferMonths: null, deferFromPeriod: null, ...base, ...x,
});
const purchase = (x: Partial<Purchase> = {}): Purchase => ({
  id: "c1", cardId: "t1", description: "Refri", category: "Casa", amount: 1_200_000, months: 12, date: "2026-03-10",
  annualRate: 0, withVat: false, settledPeriod: null, ...base, ...x,
});
const expense = (x: Partial<Transaction> = {}): Transaction => ({
  id: crypto.randomUUID(), type: "expense", date: "2026-03-10", amount: 100_000, category: "Súper", description: "", accountId: null,
  cardId: "t1", recurringId: null, period: null, source: "manual", awaitingPayment: false, ...base, ...x,
});
const payment = (x: Partial<CardPayment>): CardPayment => ({ id: crypto.randomUUID(), cardId: "t1", period: "2026-04", amount: 0, date: "2026-04-20", accountId: null, notes: "", ...base, ...x });
const empty = (): Data => ({
  accounts: [], cards: [card()], purchases: [], recurring: [], prices: [], transactions: [], payments: [], bankStatements: [], dueDates: [],
  transfers: [], budgets: [], goals: [], contributions: [], loans: [], loanPayments: [],
});

describe("paymentPeriod", () => {
  it("on or before the cutoff day falls in that month's statement", () => {
    expect(paymentPeriod({ cutoffDay: 5, dueDay: 25 }, "2026-03-05")).toBe("2026-03");
    expect(paymentPeriod({ cutoffDay: 5, dueDay: 25 }, "2026-03-06")).toBe("2026-04");
  });
  it("if the due day is before the cutoff, it is paid the following month", () => {
    expect(paymentPeriod({ cutoffDay: 20, dueDay: 10 }, "2026-03-15")).toBe("2026-04");
    expect(paymentPeriod({ cutoffDay: 20, dueDay: 10 }, "2026-12-21")).toBe("2027-02");
  });
});

describe("due date moved by the bank", () => {
  it("the statement, its status and the alerts use the moved date; other months keep the usual day", () => {
    const d = empty();
    d.dueDates.push({ id: "f1", cardId: "t1", period: "2026-03", dueDate: "2026-03-27" });
    d.transactions.push(expense({ date: "2026-03-05", amount: 50_000 }));
    const f = new Finance(d, "2026-03-26");
    expect(f.statement(d.cards[0], "2026-03")).toMatchObject({ cutoffDate: "2026-03-05", dueDate: "2026-03-27", chargesTotal: 50_000, status: "due_soon", daysUntilDue: 1 });
    expect(f.statement(d.cards[0], "2026-04")).toMatchObject({ cutoffDate: "2026-04-05", dueDate: "2026-04-25" });
    expect(f.alerts()).toContainEqual(expect.objectContaining({ title: "Oro", text: "Paga antes del 27 para no generar intereses", days: 1, amount: 50_000 }));
  });
  it("a statement is not overdue until its moved due date passes", () => {
    const d = empty();
    d.dueDates.push({ id: "f1", cardId: "t1", period: "2026-03", dueDate: "2026-03-27" });
    d.transactions.push(expense({ date: "2026-03-05", amount: 50_000 }));
    expect(new Finance(d, "2026-03-26").statement(d.cards[0], "2026-03").status).toBe("due_soon");
    expect(new Finance(d, "2026-03-28").statement(d.cards[0], "2026-03").status).toBe("overdue");
  });
});

describe("calendar", () => {
  it("shows cutoffs, due dates (moved by the bank), last installments, recurring charges and goals of the month", () => {
    const d = empty();
    d.dueDates.push({ id: "f1", cardId: "t1", period: "2026-06", dueDate: "2026-06-27" });
    d.purchases.push(purchase({ months: 3 }));
    d.recurring.push({
      id: "r1", type: "expense", isSubscription: true, description: "Netflix", category: "Suscripciones", frequency: "monthly", day: 31,
      yearlyMonth: null, accountId: null, cardId: "t1", startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
    });
    d.prices.push({ id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 29_900 });
    d.goals.push({ id: "g1", name: "Viaje", target: 1_000_000, targetDate: "2026-06-15", color: "#000", ...base });
    const events = new Finance(d, "2026-06-01").calendar("2026-06");
    expect(events.map((e) => [e.date, e.kind, e.title])).toEqual([
      ["2026-06-05", "cutoff", "Corte de Oro"],
      ["2026-06-15", "goal", "Meta: Viaje"],
      ["2026-06-27", "due", "Pago de Oro"],
      ["2026-06-27", "installment_end", "Terminas de pagar Refri"],
      ["2026-06-30", "subscription", "Netflix"],
    ]);
    const due = events.find((e) => e.kind === "due")!;
    expect(due.amount).toBe(due.statement!.noInterestPayment);
    expect(due.detail).toBe("Incluye 1 mensualidad · el banco movió la fecha");
  });
  it("a due day before the cutoff puts the cutoff in the month before the payment", () => {
    const d = empty();
    d.cards = [card({ cutoffDay: 20, dueDay: 10 })];
    const events = new Finance(d, "2026-06-01").calendar("2026-06");
    expect(events.map((e) => [e.date, e.kind])).toEqual([["2026-06-10", "due"], ["2026-06-20", "cutoff"]]);
  });
});

describe("purchaseSchedule", () => {
  it("interest-free installments split the exact amount in cents", () => {
    const s = purchaseSchedule(purchase({ amount: 1_000_000, months: 3 }), card());
    expect(s.map((p) => p.amount)).toEqual([333_333, 333_333, 333_334]);
    expect(s[0].period).toBe("2026-04");
    expect(s.at(-1)!.period).toBe("2026-06");
  });
  it("with interest uses a fixed amortization payment", () => {
    const s = purchaseSchedule(purchase({ annualRate: 3600, withVat: false }), card());
    expect(s[0].amount).toBe(120_555);
    expect(s[0].interest).toBe(36_000);
    expect(s.reduce((t, p) => t + p.principal, 0)).toBe(1_200_000);
  });
  it("settling early cuts the plan and charges the remaining balance", () => {
    const s = purchaseSchedule(purchase({ settledPeriod: "2026-07" }), card());
    expect(s).toHaveLength(4);
    expect(s.at(-1)).toMatchObject({ period: "2026-07", amount: 900_000, settlement: true });
  });
});

describe("card statement", () => {
  it("adds installments and charges, and calculates the minimum", () => {
    const d = empty();
    d.purchases.push(purchase());
    d.transactions.push(expense({ amount: 200_000 }));
    const st = new Finance(d, "2026-04-01").statement(d.cards[0], "2026-04");
    expect(st.noInterestPayment).toBe(300_000);
    // installment + max(1.5 % of 2,000, 1.25 % of 50,000)
    expect(st.minimumPayment).toBe(100_000 + 62_500);
    expect(st.status).toBe("pending");
  });
  it("what is not paid carries over as previous balance", () => {
    const d = empty();
    d.transactions.push(expense({ amount: 200_000 }));
    d.payments.push(payment({ amount: 50_000 }));
    const f = new Finance(d, "2026-05-01");
    expect(f.statement(d.cards[0], "2026-04").status).toBe("partial");
    expect(f.statement(d.cards[0], "2026-05").previousBalance).toBe(150_000);
  });
  it("a statement not yet due does not pile up into the following months", () => {
    const d = empty();
    d.transactions.push(expense({ date: "2026-04-10", amount: 200_000 }), expense({ date: "2026-05-10", amount: 300_000 }));
    const f = new Finance(d, "2026-04-20");
    // May's statement (due May 25) is still unpaid but not due: June shows only its own charges.
    expect(f.statement(d.cards[0], "2026-05").noInterestPayment).toBe(200_000);
    expect(f.statement(d.cards[0], "2026-06").previousBalance).toBe(0);
    expect(f.statement(d.cards[0], "2026-06").noInterestPayment).toBe(300_000);
    // Once May's due date passes unpaid, it carries over.
    expect(new Finance(d, "2026-05-26").statement(d.cards[0], "2026-06").noInterestPayment).toBe(500_000);
  });
  it("a payment before the due date is an advance that still shows what is left", () => {
    const d = empty();
    d.transactions.push(expense({ amount: 1_000_000 }));
    d.payments.push(payment({ amount: 300_000, date: "2026-04-10" }));
    const st = new Finance(d, "2026-04-10").statement(d.cards[0], "2026-04");
    expect(st.paid).toBeGreaterThanOrEqual(st.minimumPayment);
    expect(st).toMatchObject({ status: "advance", remaining: 700_000 });
    // Once the due date passes, only the minimum was covered.
    expect(new Finance(d, "2026-04-26").statement(d.cards[0], "2026-04").status).toBe("minimum");
  });
  it("warns about what is left of an advance close to the due date", () => {
    const d = empty();
    d.transactions.push(expense({ amount: 1_000_000 }));
    d.payments.push(payment({ amount: 300_000, date: "2026-04-10" }));
    expect(new Finance(d, "2026-04-10").alerts().some((a) => a.text.includes("te faltan"))).toBe(false);
    const alert = new Finance(d, "2026-04-22").alerts().find((a) => a.text.includes("te faltan"));
    expect(alert?.text).toContain("antes del 25");
    expect(alert).toMatchObject({ days: 3, amount: 700_000 });
  });
  it("the real bank statement overrides and shows the difference", () => {
    const d = empty();
    d.transactions.push(expense({ amount: 200_000 }));
    d.bankStatements.push({ id: "e1", cardId: "t1", period: "2026-04", noInterestPayment: 245_000, minimumPayment: 70_000, notes: "", ...base });
    const f = new Finance(d, "2026-04-01");
    const st = f.statement(d.cards[0], "2026-04");
    expect(st).toMatchObject({ noInterestPayment: 245_000, minimumPayment: 70_000, calculated: 200_000, difference: 45_000 });
    expect(f.used(d.cards[0])).toBe(245_000);
    d.payments.push(payment({ amount: 245_000 }));
    const f2 = new Finance(d, "2026-05-01");
    expect(f2.statement(d.cards[0], "2026-04").status).toBe("paid");
    expect(f2.statement(d.cards[0], "2026-05").previousBalance).toBe(0);
    expect(f2.used(d.cards[0])).toBe(0);
  });
  it("a paid installment counts toward progress", () => {
    const d = empty();
    d.purchases.push(purchase());
    d.payments.push(payment({ period: "2026-04", amount: 100_000 }), payment({ period: "2026-05", amount: 100_000 }));
    const st = new Finance(d, "2026-05-10").purchaseStatus(d.purchases[0]);
    expect(st.paidCount).toBe(2);
    expect(st.remaining).toBe(1_000_000);
  });
  it("an installment whose due date already passed counts as paid", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    d.purchases.push(purchase({ amount: 1_100_000, months: 11, date: "2026-01-01" }));
    const st = new Finance(d, "2026-10-19").purchaseStatus(d.purchases[0]);
    expect(st.schedule[0].period).toBe("2026-02");
    expect(st.end).toBe("2026-12");
    // Feb–Oct are due by Oct 2; Nov (due Nov 2) is still pending.
    expect(st.paidCount).toBe(9);
    expect(st.remaining).toBe(200_000);
  });
  it("counts installments already on a bank statement apart from the paid ones", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    d.purchases.push(purchase({ amount: 600_000, months: 6, date: "2026-08-31" }));
    const st = new Finance(d, "2026-10-20").purchaseStatus(d.purchases[0]);
    // 1st installment: Sep 12 statement, due Oct 2 (paid). 2nd: Oct 12 statement, due Nov 2 (billed, not due yet).
    expect(st.paidCount).toBe(1);
    expect(st.billedCount).toBe(2);
  });
  it("tells each installment apart: paid, on a statement, or still to come", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    d.purchases.push(purchase({ amount: 600_000, months: 6, date: "2026-08-31" }));
    const st = new Finance(d, "2026-10-20").purchaseStatus(d.purchases[0]);
    expect(st.installments.map((x) => x.state)).toEqual(["paid", "billed", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(st.installments[1]).toMatchObject({ period: "2026-11", dueDate: "2026-11-02", cutoffDate: "2026-10-12" });
  });
  it("a credit balance does not mark future installments as paid", () => {
    const d = empty();
    d.purchases.push(purchase({ amount: 600_000, months: 6, date: "2026-06-03" }));
    // Paid much more than June's statement: the extra is carried as credit to the next months.
    d.payments.push(payment({ period: "2026-06", amount: 700_000, date: "2026-06-20" }));
    const f = new Finance(d, "2026-06-21");
    expect(f.statement(d.cards[0], "2026-07").status).toBe("paid");
    const st = f.purchaseStatus(d.purchases[0]);
    expect(st.paidCount).toBe(1);
    expect(st.active).toBe(true);
  });
  it("settles past-due months that were paid at the bank but never recorded", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    d.purchases.push(purchase({ amount: 1_100_000, months: 11, date: "2026-01-01" }));
    const today = "2026-10-19";
    // Without payments, every unpaid month piles up into October's statement.
    expect(new Finance(d, today).statement(d.cards[0], "2026-10").noInterestPayment).toBe(900_000);
    const payments = overduePayments(d, today, "t1");
    expect(payments.map((p) => p.period)).toEqual(["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect(payments.every((p) => p.amount === 100_000)).toBe(true);
    expect(payments[0].date).toBe("2026-02-02");
    d.payments.push(...payments.map((p, i) => ({ ...p, id: `p${i}`, accountId: null, notes: "", ...base })));
    const f = new Finance(d, today);
    expect(f.statement(d.cards[0], "2026-10").status).toBe("paid");
    expect(f.statement(d.cards[0], "2026-11").noInterestPayment).toBe(100_000);
    expect(f.used(d.cards[0])).toBe(200_000);
    expect(overduePayments(d, today, "t1")).toEqual([]);
  });
});

describe("automatic deferral of big purchases", () => {
  // Cutoff 5, due 25: purchases from Mar 6 to Apr 5 are paid in the April statement.
  const amex = () => card({ deferMinAmount: 240_000, deferMonths: 3, deferFromPeriod: "2026-04" });
  const setup = () => {
    const d = empty();
    d.cards = [amex()];
    d.transactions.push(
      expense({ id: "big1", date: "2026-03-10", amount: 300_000, category: "Casa" }),
      expense({ id: "big2", date: "2026-04-02", amount: 240_000, category: "Ropa" }),
      expense({ id: "small", date: "2026-03-20", amount: 239_999 }),
      // Next cutoff: its own plan.
      expense({ id: "big3", date: "2026-04-10", amount: 600_000, category: "Casa" }),
    );
    return d;
  };

  it("adds up the purchases of at least the minimum in each cutoff and splits the total into interest-free months", () => {
    const f = new Finance(setup(), "2026-04-01");
    const c = f.d.cards[0];
    const apr = f.statement(c, "2026-04");
    expect(apr.charges.map((t) => t.id)).toEqual(["small"]);
    expect(apr.deferred.map((t) => t.id).sort()).toEqual(["big1", "big2"]);
    expect(apr.installments).toHaveLength(1);
    expect(apr.installments[0].purchase.amount).toBe(540_000);
    expect(apr.installmentsTotal).toBe(180_000);
    expect(apr.noInterestPayment).toBe(180_000 + 239_999);
    // May: 2nd installment of April's plan + 1st of May's.
    expect(f.statement(c, "2026-05").installmentsTotal).toBe(180_000 + 200_000);
    expect(f.statement(c, "2026-06").installmentsTotal).toBe(180_000 + 200_000);
    expect(f.statement(c, "2026-07").installmentsTotal).toBe(200_000);
    expect(f.statement(c, "2026-08").installmentsTotal).toBe(0);
    expect(f.installmentsIn("2026-05")).toBe(380_000);
  });

  it("the outlook shows installments by month and when each plan frees up money", () => {
    const d = setup();
    d.purchases.push(purchase({ id: "tv", description: "Tele", amount: 120_000, months: 2, date: "2026-03-10" }));
    const f = new Finance(d, "2026-04-01");
    const out = f.installmentOutlook(5);
    expect(out.map((r) => r.period)).toEqual(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]);
    expect(out.map((r) => r.total)).toEqual([180_000 + 60_000, 380_000 + 60_000, 380_000, 200_000, 0]);
    expect(out[1].byCard.get("t1")).toBe(440_000);
    // The TV's last installment is in May, so June frees it; July frees April's plan, August May's.
    expect(out[2].freed.map((x) => x.purchase.id)).toEqual(["tv"]);
    expect(out[2].freedTotal).toBe(60_000);
    expect(out[3].freedTotal).toBe(180_000);
    expect(out[4].freedTotal).toBe(200_000);
    expect(out[0].freed).toEqual([]);
  });

  it("the credit used still counts the whole purchases", () => {
    const f = new Finance(setup(), "2026-04-01");
    expect(f.used(f.d.cards[0])).toBe(300_000 + 240_000 + 239_999 + 600_000);
  });

  it("statements before the rule's start month are left as they were", () => {
    const d = setup();
    d.transactions.push(expense({ id: "old", date: "2026-02-10", amount: 500_000 }));
    const f = new Finance(d, "2026-04-01");
    const mar = f.statement(f.d.cards[0], "2026-03");
    expect(mar.charges.map((t) => t.id)).toEqual(["old"]);
    expect(mar.installments).toHaveLength(0);
  });

  it("the month summary counts the installments, split among the categories of the purchases", () => {
    const f = new Finance(setup(), "2026-04-01");
    const s = f.monthSummary("2026-04");
    expect(s.expenses).toBe(239_999);
    expect(s.installments).toBe(180_000);
    expect(new Map(s.byCategory).get("Casa")).toBe(100_000);
    expect(new Map(s.byCategory).get("Ropa")).toBe(80_000);
  });

  it("a difference against the bank statement is never deferred", () => {
    const d = setup();
    d.transactions.push(expense({ id: "diff", date: "2026-04-05", amount: 1_811_122, category: "Sin identificar", source: "difference" }));
    const f = new Finance(d, "2026-04-01");
    const apr = f.statement(f.d.cards[0], "2026-04");
    expect(apr.charges.map((t) => t.id).sort()).toEqual(["diff", "small"]);
    expect(apr.installments[0].purchase.amount).toBe(540_000);
  });

  it("cards without a rule pay big purchases in full", () => {
    const d = setup();
    d.cards = [card()];
    const f = new Finance(d, "2026-04-01");
    expect(f.statement(f.d.cards[0], "2026-04").noInterestPayment).toBe(300_000 + 240_000 + 239_999);
  });
});

describe("recurring charges and subscriptions", () => {
  const r: Recurring = {
    id: "r1", type: "expense", isSubscription: true, description: "Streaming", category: "Entretenimiento", frequency: "monthly", day: 15,
    yearlyMonth: null, accountId: null, cardId: "t1", startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
  };
  const prices: RecurringPrice[] = [
    { id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 19_900 },
    { id: "p2", recurringId: "r1", startPeriod: "2026-04", amount: 21_900 },
  ];
  it("uses the price in effect each month", () => {
    expect(chargeInPeriod(r, prices, "2026-03")).toBe(19_900);
    expect(chargeInPeriod(r, prices, "2026-04")).toBe(21_900);
  });
  it("once canceled it no longer charges after its last month", () => {
    const c = { ...r, endPeriod: "2026-05" };
    expect(chargeInPeriod(c, prices, "2026-05")).toBe(21_900);
    expect(chargeInPeriod(c, prices, "2026-06")).toBe(0);
    expect(nextCharge(c, prices, "2026-05-20")).toBeNull();
  });
  it("yearly only charges in its month", () => {
    const a = { ...r, frequency: "yearly" as const, yearlyMonth: 3 };
    expect(chargeInPeriod(a, prices, "2026-03")).toBe(19_900);
    expect(chargeInPeriod(a, prices, "2026-04")).toBe(0);
    expect(chargeInPeriod(a, prices, "2027-03")).toBe(21_900);
  });
  it("shows the starting price of one that has not started yet", () => {
    const later = { ...r, startPeriod: "2027-01" };
    const laterPrices = [{ ...prices[0], startPeriod: "2027-01" }];
    expect(currentPrice(laterPrices, "r1", "2026-12")).toBe(0);
    expect(displayPeriod(later, "2026-12")).toBe("2027-01");
    expect(currentPrice(laterPrices, "r1", displayPeriod(later, "2026-12"))).toBe(19_900);
    expect(displayPeriod(r, "2026-12")).toBe("2026-12");
    expect(displayPeriod({ ...r, endPeriod: "2026-05" }, "2026-12")).toBe("2026-05");
  });
  it("generates the missing occurrences up to today, only once", () => {
    const pending = pendingOccurrences({ recurring: [r], prices, transactions: [] }, "2026-03-14");
    expect(pending.map((p) => p.period)).toEqual(["2026-01", "2026-02"]);
    const done = expense({ recurringId: "r1", period: "2026-01" });
    expect(pendingOccurrences({ recurring: [r], prices, transactions: [done] }, "2026-03-15").map((p) => p.period)).toEqual(["2026-02", "2026-03"]);
  });
});

describe("month summary", () => {
  it("a card expense after the cutoff counts in the month its statement is due", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    // Oct 20 is after the Oct 12 cutoff: Nov 12 statement, due Dec 2.
    d.transactions.push(expense({ date: "2026-10-20", amount: 50_000 }), expense({ date: "2026-10-10", amount: 30_000 }));
    const f = new Finance(d, "2026-10-20");
    expect(f.monthSummary("2026-10").expenses).toBe(0);
    expect(f.monthSummary("2026-11").expenses).toBe(30_000);
    expect(f.monthSummary("2026-12").expenses).toBe(50_000);
  });
  it("expenses paid from an account and income count on their date", () => {
    const d = empty();
    d.transactions.push(expense({ date: "2026-10-20", cardId: null, accountId: "a1" }), expense({ type: "income", date: "2026-10-20", cardId: null, accountId: "a1" }));
    const s = new Finance(d, "2026-10-20").monthSummary("2026-10");
    expect(s.expenses).toBe(100_000);
    expect(s.income).toBe(100_000);
  });
  it("projects a card subscription in the month its statement is due, only once", () => {
    const d = empty();
    d.cards[0] = card({ cutoffDay: 12, dueDay: 2 });
    d.recurring.push({
      id: "r1", type: "expense", isSubscription: true, description: "Streaming", category: "Entretenimiento", frequency: "monthly", day: 15,
      yearlyMonth: null, accountId: null, cardId: "t1", startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
    });
    d.prices.push({ id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 19_900 });
    const f = new Finance(d, "2026-10-14");
    // Charged Oct 15 → Nov 12 statement, due Dec 2.
    expect(f.monthSummary("2026-11").projectedExpenses).toBe(0);
    expect(f.projected("2026-12").map((x) => x.date)).toEqual(["2026-10-15"]);
    d.transactions.push(expense({ date: "2026-10-15", amount: 19_900, recurringId: "r1", period: "2026-10" }));
    const g = new Finance(d, "2026-10-16");
    expect(g.projected("2026-12")).toEqual([]);
    expect(g.monthSummary("2026-12").expenses).toBe(19_900);
  });
});

describe("alerts", () => {
  it("warns about a card payment due tomorrow, also when its big purchases were deferred", () => {
    const d = empty();
    d.cards[0] = card({ name: "Amex Gold", cutoffDay: 28, dueDay: 17, deferMinAmount: 240_000, deferMonths: 3, deferFromPeriod: "2026-01" });
    d.transactions.push(expense({ date: "2026-10-10", amount: 300_000 }), expense({ date: "2026-10-12", amount: 50_000 }));
    const alert = new Finance(d, "2026-11-16").alerts().find((a) => a.kind === "card");
    expect(alert).toMatchObject({ level: "warning", title: "Amex Gold", text: "Paga antes del 17 para no generar intereses", days: 1, amount: 150_000 });
    expect(new Finance(d, "2026-11-17").alerts().find((a) => a.kind === "card")?.text).toBe("Paga hoy para no generar intereses");
  });
  it("shows the card's next cutoff in the week before, with what the statement carries so far", () => {
    const d = empty();
    d.cards[0] = card({ name: "Amex Gold", cutoffDay: 28, dueDay: 17 });
    d.transactions.push(expense({ date: "2026-11-29", amount: 120_000 }), expense({ date: "2026-12-10", amount: 30_000 }));
    expect(new Finance(d, "2026-12-20").alerts().some((a) => a.kind === "cutoff")).toBe(false);
    expect(new Finance(d, "2026-12-23").alerts().find((a) => a.kind === "cutoff")).toMatchObject({
      level: "info", title: "Amex Gold", text: "Corta el 28; llevas $1,500.00 en este corte", days: 5, href: "/cards/t1?month=2027-01",
    });
    expect(new Finance(d, "2026-12-27").alerts().find((a) => a.kind === "cutoff")?.text).toBe("Corta mañana; llevas $1,500.00 en este corte");
    expect(new Finance(d, "2026-12-28").alerts().find((a) => a.kind === "cutoff")?.text).toBe("Corta hoy; llevas $1,500.00 en este corte");
    // The day after, the next cutoff is a month away.
    expect(new Finance(d, "2026-12-29").alerts().some((a) => a.kind === "cutoff")).toBe(false);
  });
  it("warns about a fixed bill paid from an account like a card payment", () => {
    const d = empty();
    d.recurring.push({
      id: "r1", type: "expense", isSubscription: false, description: "Renta", category: "Casa", frequency: "monthly", day: 22,
      yearlyMonth: null, accountId: "a1", cardId: null, startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
    });
    d.prices.push({ id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 800_000 });
    const f = new Finance(d, "2026-10-20");
    expect(f.alerts()).toContainEqual({
      kind: "bill", level: "warning", title: "Renta", text: "Paga el 22", href: "/subscriptions", amount: 800_000, days: 2, pay: { recurringId: "r1", period: "2026-10" },
    });
    expect(new Finance(d, "2026-10-16").alerts()).toEqual([]);
    expect(f.monthSummary("2026-10").projectedExpenses).toBe(800_000);
  });
});

describe("fixed bills marked as paid", () => {
  const rent = (d: Data) => {
    d.recurring.push({
      id: "r1", type: "expense", isSubscription: false, description: "Camioneta", category: "Auto", frequency: "monthly", day: 4,
      yearlyMonth: null, accountId: "a1", cardId: null, startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
    });
    d.prices.push({ id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 582_700 });
  };
  const bills = (d: Data, today: string) => new Finance(d, today).alerts().filter((a) => a.kind === "bill");
  it("only bills paid by hand wait to be marked as paid", () => {
    expect(paidByHand({ type: "expense", isSubscription: false, cardId: null })).toBe(true);
    expect(paidByHand({ type: "expense", isSubscription: false, cardId: "t1" })).toBe(false);
    expect(paidByHand({ type: "expense", isSubscription: true, cardId: null })).toBe(false);
    expect(paidByHand({ type: "income", isSubscription: false, cardId: null })).toBe(false);
  });
  it("a past charge not marked as paid stays as overdue until it is", () => {
    const d = empty();
    rent(d);
    d.transactions.push(expense({ id: "x1", cardId: null, accountId: "a1", date: "2027-01-04", amount: 582_700, recurringId: "r1", period: "2027-01", source: "recurring", awaitingPayment: true }));
    expect(bills(d, "2027-01-04")).toEqual([expect.objectContaining({ level: "warning", text: "Paga hoy", days: 0, pay: { transactionId: "x1" } })]);
    expect(bills(d, "2027-01-06")).toEqual([
      expect.objectContaining({ level: "critical", title: "Camioneta", text: "Venció el 4 ene; ¿ya lo pagaste?", amount: 582_700, days: -2, pay: { transactionId: "x1" } }),
    ]);
    d.transactions[0].awaitingPayment = false;
    expect(bills(d, "2027-01-06")).toEqual([]);
  });
  it("an upcoming charge already paid ahead of time no longer shows", () => {
    const d = empty();
    rent(d);
    expect(bills(d, "2027-01-01")).toEqual([expect.objectContaining({ text: "Paga el 4", days: 3, pay: { recurringId: "r1", period: "2027-01" } })]);
    d.transactions.push(expense({ cardId: null, accountId: "a1", date: "2027-01-04", amount: 582_700, recurringId: "r1", period: "2027-01", source: "recurring" }));
    expect(bills(d, "2027-01-01")).toEqual([]);
  });
});

describe("widget summary", () => {
  it("shows what is left, the next payment still owed and the next cutoff across cards", () => {
    const d = empty();
    d.cards = [card({ id: "t1", name: "Amex Gold", cutoffDay: 28, dueDay: 17 }), card({ id: "t2", name: "Azul", cutoffDay: 10, dueDay: 30 })];
    d.transactions.push(
      expense({ cardId: "t1", date: "2026-11-20", amount: 150_000 }), // paid on Dec 17
      expense({ cardId: "t1", date: "2026-12-05", amount: 40_000 }), // Jan 17, cutoff Dec 28
      expense({ cardId: "t2", date: "2026-12-02", amount: 70_000 }), // Dec 30, cutoff Dec 10
    );
    d.payments.push(payment({ cardId: "t1", period: "2026-12", amount: 150_000, date: "2026-12-15" }));
    const w = new Finance(d, "2026-12-23").widgetSummary();
    expect(w).toMatchObject({ today: "2026-12-23", period: "2026-12" });
    expect(w.nextPayment).toMatchObject({ card: "Azul", amount: 70_000, date: "2026-12-30", days: 7, overdue: false });
    expect(w.nextCutoff).toMatchObject({ card: "Amex Gold", amount: 40_000, date: "2026-12-28", days: 5 });
    expect(w.left).toBe(new Finance(d, "2026-12-23").monthSummary("2026-12").expectedBalance);
  });
  it("puts an overdue payment first and has nothing to show without cards", () => {
    const d = empty();
    d.transactions.push(expense({ date: "2026-11-02", amount: 50_000 })); // due Nov 25, never paid
    expect(new Finance(d, "2026-12-01").widgetSummary().nextPayment).toMatchObject({ date: "2026-11-25", overdue: true, days: -6 });
    d.cards = [];
    expect(new Finance(d, "2026-12-01").widgetSummary()).toMatchObject({ nextPayment: null, nextCutoff: null });
  });
});

describe("simulator and best card", () => {
  it("a new purchase lowers available credit and adds to upcoming payments", () => {
    const d = empty();
    const sim = new Finance(d, "2026-04-02").simulate({ cardId: "t1", amount: 600_000, months: 6, date: "2026-04-02", annualRate: 0, withVat: false, settledPeriod: null })!;
    expect(sim.availableAfter).toBe(4_400_000);
    expect(sim.rows[0]).toMatchObject({ period: "2026-04", extra: 100_000 });
    expect(sim.rows[6].extra).toBe(0);
  });
  it("future months assume earlier statements were paid in full", () => {
    const d = empty();
    d.purchases.push(purchase({ date: "2026-03-10", months: 12 }));
    d.transactions.push(expense({ date: "2026-03-10", amount: 500_000 }));
    const sim = new Finance(d, "2026-04-02").simulate({ cardId: "t1", amount: 600_000, months: 6, date: "2026-04-02", annualRate: 0, withVat: false, settledPeriod: null })!;
    expect(sim.rows[0].before).toBe(600_000);
    expect(sim.rows[1].before).toBe(100_000);
  });
  it("recommends the card that gives the most days to pay", () => {
    const d = empty();
    d.cards.push(card({ id: "t2", name: "Clásica", cutoffDay: 20, dueDay: 10 }));
    const [best] = new Finance(d, "2026-04-06").bestCardToday();
    expect(best.card.name).toBe("Oro");
    expect(best.dueDate).toBe("2026-05-25");
  });
});

it("addMonths crosses years", () => {
  expect(addMonths("2026-11", 3)).toBe("2027-02");
  expect(addMonths("2026-01", -1)).toBe("2025-12");
});

describe("cash flow projection", () => {
  // Today: Nov 10. Salary of $20,000 on the 15th, rent of $12,000 on the 1st, both from the debit account. A $30,000 purchase
  // at 3 months (Oct, Nov, Dec statements); October's was already paid.
  const setup = () => {
    const d = empty();
    d.accounts.push({ id: "a1", name: "Débito", type: "debit", openingBalance: 0, color: "#000", ...base });
    const rec = (id: string, type: "income" | "expense", description: string, day: number): Recurring => ({
      id, type, isSubscription: false, description, category: "Casa", frequency: "monthly", day, yearlyMonth: null, accountId: "a1", cardId: null,
      startPeriod: "2026-01", endPeriod: null, canceledOn: null, ...base,
    });
    d.recurring.push(rec("r1", "income", "Sueldo", 15), rec("r2", "expense", "Renta", 1));
    d.prices.push({ id: "p1", recurringId: "r1", startPeriod: "2026-01", amount: 2_000_000 }, { id: "p2", recurringId: "r2", startPeriod: "2026-01", amount: 1_200_000 });
    d.purchases.push(purchase({ amount: 3_000_000, months: 3, date: "2026-10-01" }));
    d.payments.push(payment({ period: "2026-10", amount: 1_000_000, date: "2026-10-20" }));
    return d;
  };

  it("adds only what is still to come this month, then whole months with card statements and variable spending", () => {
    const flow = new Finance(setup(), "2026-11-10").cashFlow({ months: 4, variable: 300_000 });
    expect(flow.rows.map((r) => [r.period, r.income, r.expenses, r.cards, r.end])).toEqual([
      ["2026-11", 2_000_000, 0, 1_000_000, 1_000_000],
      ["2026-12", 2_000_000, 1_500_000, 1_000_000, 500_000],
      ["2027-01", 2_000_000, 1_500_000, 0, 1_000_000],
      ["2027-02", 2_000_000, 1_500_000, 0, 1_500_000],
    ]);
    expect(flow).toMatchObject({ start: 0, lowest: 0, freeToSpend: 0, positiveFrom: "2026-11", monthlySaving: 250_000 });
  });

  it("starts from the accounts' balance and finds the month it turns and stays positive", () => {
    const d = setup();
    d.transactions.push(expense({ date: "2026-11-02", amount: 800_000, accountId: "a1", cardId: null }));
    const flow = new Finance(d, "2026-11-10").cashFlow({ months: 4, variable: 300_000 });
    expect(flow.rows.map((r) => r.end)).toEqual([200_000, -300_000, 200_000, 700_000]);
    expect(flow).toMatchObject({ start: -800_000, lowest: -800_000, positiveFrom: "2027-01", monthlySaving: 200_000 });
  });

  it("never positive within the projection", () => {
    const flow = new Finance(setup(), "2026-11-10").cashFlow({ months: 4, variable: 1_000_000 });
    expect(flow).toMatchObject({ positiveFrom: null, monthlySaving: 0 });
  });

  it("a cash purchase that does not fit today says how short it falls and from which month it fits", () => {
    const f = new Finance(setup(), "2026-11-10");
    const r = f.canAfford({ amount: 800_000, months: 1, date: "2026-11-10", annualRate: 0, cardId: null }, { months: 6, variable: 300_000 });
    expect(r).toMatchObject({ affordable: false, shortBy: 300_000, fitsFrom: "2027-01" });
  });

  it("a card purchase at months is paid from the next statements", () => {
    const f = new Finance(setup(), "2026-11-10");
    const r = f.canAfford({ amount: 900_000, months: 3, date: "2026-11-10", annualRate: 0, cardId: "t1" }, { months: 4, variable: 300_000 });
    expect(r.flow.rows.map((x) => [x.period, x.purchase, x.end])).toEqual([
      ["2026-11", 0, 1_000_000],
      ["2026-12", 300_000, 200_000],
      ["2027-01", 300_000, 400_000],
      ["2027-02", 300_000, 600_000],
    ]);
    expect(r).toMatchObject({ affordable: true, fitsFrom: "2026-11" });
  });
});

describe("todayISO", () => {
  it("uses Mexico City's date, not the server's UTC date", () => {
    // 6:30 PM on Nov 16 in Mexico City is already Nov 17 in UTC.
    expect(todayISO(new Date("2026-11-17T00:30:00Z"))).toBe("2026-11-16");
    expect(todayISO(new Date("2026-11-17T06:30:00Z"))).toBe("2026-11-17");
  });
});

describe("loans", () => {
  const loan = (x: Partial<Loan> = {}): Loan => ({
    id: "l1", direction: "borrowed", name: "Préstamo de mi hermano", lender: "", amount: 1_000_000, total: null, date: "2026-03-01", accountId: null,
    payments: null, paymentDay: null, firstPeriod: null, dueDate: null, position: 0, notes: "", ...base, ...x,
  });
  const paid = (amount: number, date = "2026-04-01", accountId: string | null = null) => ({ id: crypto.randomUUID(), loanId: "l1", amount, date, accountId, ...base });

  it("splits the total into equal monthly payments; the last one absorbs the rounding", () => {
    const s = loanSchedule(loan({ total: 1_000_000, payments: 3, paymentDay: 31, firstPeriod: "2026-04" }));
    expect(s.map((x) => [x.date, x.amount])).toEqual([["2026-04-30", 333_333], ["2026-05-31", 333_333], ["2026-06-30", 333_334]]);
    expect(loanSchedule(loan())).toEqual([]);
  });

  it("payments cover the installments in order; a short one leaves the rest overdue once its date passes", () => {
    const l = loan({ total: 1_200_000, payments: 4, paymentDay: 15, firstPeriod: "2026-04" });
    const st = loanStatus(l, [paid(300_000), paid(100_000)], "2026-05-20");
    expect(st).toMatchObject({ total: 1_200_000, paid: 400_000, remaining: 800_000, interest: 200_000, paidCount: 1, overdue: 200_000 });
    expect(st.installments.map((x) => [x.state, x.owed])).toEqual([["paid", 0], ["overdue", 200_000], ["upcoming", 300_000], ["upcoming", 300_000]]);
    expect(st.next).toMatchObject({ date: "2026-05-15", amount: 200_000, number: 2, days: -5 });
    // Before the date it is only partly paid, not overdue.
    expect(loanStatus(l, [paid(300_000), paid(100_000)], "2026-05-10").installments[1].state).toBe("partial");
  });

  it("without a plan, the whole balance is due on the agreed date (or whenever, without one)", () => {
    expect(loanStatus(loan({ dueDate: "2026-06-30" }), [paid(400_000)], "2026-06-01")).toMatchObject({ remaining: 600_000, overdue: 0, next: { date: "2026-06-30", amount: 600_000, days: 29 } });
    expect(loanStatus(loan({ dueDate: "2026-06-30" }), [paid(400_000)], "2026-07-02").overdue).toBe(600_000);
    expect(loanStatus(loan(), [], "2026-07-02")).toMatchObject({ next: null, overdue: 0 });
    expect(loanStatus(loan(), [paid(1_000_000)], "2026-07-02")).toMatchObject({ done: true, remaining: 0, pct: 1 });
  });

  it("the money borrowed enters its account and the payments leave it; loans show in alerts, the calendar and the cash projection", () => {
    const acc: Account = { id: "a1", name: "Nómina", type: "debit", openingBalance: 0, color: "#000", ...base };
    const d = { ...empty(), cards: [], accounts: [acc] };
    d.loans.push(loan({ accountId: "a1", total: 1_200_000, payments: 4, paymentDay: 15, firstPeriod: "2026-04" }));
    d.loanPayments.push(paid(300_000, "2026-04-15", "a1"));
    const f = new Finance(d, "2026-05-12");
    expect(f.accountBalance(acc)).toBe(700_000);
    expect(f.alerts()).toContainEqual(expect.objectContaining({ kind: "loan", level: "warning", text: "Paga el 15 (pago 2 de 4)", amount: 300_000, days: 3 }));
    expect(f.calendar("2026-05")).toContainEqual(expect.objectContaining({ kind: "loan", date: "2026-05-15", title: "Préstamo: Préstamo de mi hermano", amount: 300_000 }));
    expect(f.cashFlow({ months: 3 }).rows.map((r) => r.expenses)).toEqual([300_000, 300_000, 300_000]);
    // Overdue: critical alert, and the current month of the projection carries it.
    const late = new Finance(d, "2026-06-01");
    expect(late.alerts()[0]).toMatchObject({ kind: "loan", level: "critical", amount: 300_000 });
    expect(late.loanPaymentsIn("2026-06")).toBe(600_000);
  });

  it("money lent leaves its account, collections come back to it and count as income; overdue ones only warn", () => {
    const acc: Account = { id: "a1", name: "Nómina", type: "debit", openingBalance: 2_000_000, color: "#000", ...base };
    const d = { ...empty(), cards: [], accounts: [acc] };
    d.loans.push(loan({ direction: "lent", lender: "Luis", accountId: "a1", payments: 4, paymentDay: 15, firstPeriod: "2026-04" }));
    d.loanPayments.push(paid(250_000, "2026-04-15", "a1"));
    const f = new Finance(d, "2026-05-13");
    expect(f.accountBalance(acc)).toBe(1_250_000);
    expect(f.loans()).toEqual([]);
    expect(f.loans("lent")).toHaveLength(1);
    expect(f.loanPaymentsIn("2026-05")).toBe(0);
    expect(f.loanPaymentsIn("2026-05", "lent")).toBe(250_000);
    expect(f.alerts()).toContainEqual(expect.objectContaining({ kind: "loan_in", level: "info", title: "Luis", text: "Te paga el 15 (pago 2 de 4)" }));
    expect(f.calendar("2026-05")).toContainEqual(expect.objectContaining({ kind: "loan_in", date: "2026-05-15", title: "Te paga: Luis", amount: 250_000 }));
    const flow = f.cashFlow({ months: 3 }).rows;
    expect(flow.map((r) => r.income)).toEqual([250_000, 250_000, 250_000]);
    expect(flow.map((r) => r.expenses)).toEqual([0, 0, 0]);
    const late = new Finance(d, "2026-06-01");
    expect(late.alerts()[0]).toMatchObject({ kind: "loan_in", level: "warning", amount: 250_000, text: "Te debe $2,500.00 atrasados desde hace 17 días" });
  });
});
