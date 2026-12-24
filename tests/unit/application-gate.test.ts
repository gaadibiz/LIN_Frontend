import { expect, test } from "@playwright/test";
import {
  formatApplicationStatus,
  getApplicationBlock,
  getReapplyEligibilityBlock,
  getReloanEligibilityBlock,
  isApplicationBlockedError,
} from "../../lib/application-gate";

const NOW = new Date("2026-12-24T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const block = (...applications: object[]) => getApplicationBlock(applications, NOW);
const reloan = (...applications: object[]) => getReloanEligibilityBlock(applications, NOW);

for (const status of ["PENDING", "IN_PROCESS", "In Process", "in-process", "HOLD", "On Hold", null]) {
  test(`in-process status ${status} blocks for 30 days`, () => {
    const at = (days: number) => ({ status, createdAt: daysAgo(90), statusUpdatedAt: daysAgo(days) });
    expect(block(at(0))).toMatchObject({ kind: "in-process", daysRemaining: 30 });
    expect(block(at(29.99))).toMatchObject({ kind: "in-process", daysRemaining: 1 });
    expect(block(at(30))).toBeNull();
  });
}

test("rejection blocks for 30 days from the rejection date, then expires", () => {
  const at = (days: number) => ({ status: "REJECTED", createdAt: daysAgo(90), rejectedAt: daysAgo(days) });
  expect(block(at(1))).toMatchObject({ kind: "cooldown", cooldown: { daysRemaining: 29 } });
  expect(block(at(29.99))?.kind).toBe("cooldown");
  expect(block(at(30))).toBeNull();
});

test("editing an in-process application does not extend the wait; hold uses the later date", () => {
  const dates = { createdAt: daysAgo(31), updatedAt: daysAgo(1) };
  expect(block({ status: "IN_PROCESS", ...dates })).toBeNull();
  expect(block({ status: "HOLD", ...dates })).toMatchObject({ daysRemaining: 29 });
});

for (const status of ["APPROVED", "DISBURSED", "LIVE", "OVERDUE", "PARTIALLY_PAID", "CLOSED", "CANCELLED", "SOMETHING_NEW"]) {
  test(`status ${status} imposes no restriction`, () => {
    expect(block({ status, createdAt: daysAgo(1) })).toBeNull();
  });
}

test("no applications, or only an unsubmitted draft, is not blocked", () => {
  expect(getApplicationBlock(undefined, NOW)).toBeNull();
  expect(block()).toBeNull();
  expect(block({ status: "PENDING", submitted: false, createdAt: daysAgo(1) })).toBeNull();
});

test("with several applications the restriction that ends last is reported", () => {
  const rejected = { status: "REJECTED", rejectedAt: daysAgo(5) };
  const pending = { id: 2, status: "PENDING", createdAt: daysAgo(20) };
  expect(block(pending, rejected)?.kind).toBe("cooldown");
  expect(block({ ...pending, createdAt: daysAgo(2) }, rejected)?.kind).toBe("in-process");
  expect(block({ status: "CLOSED", createdAt: daysAgo(200) }, pending)?.kind).toBe("in-process");
});

test("the dashboard panel agrees with the gate and carries the date", () => {
  const applications = [{ status: "PENDING", createdAt: daysAgo(10) }];
  expect(getReapplyEligibilityBlock(applications, NOW)).toMatchObject({
    kind: "in-process",
    daysRemaining: 20,
    availableFrom: new Date(NOW.getTime() + 20 * DAY),
  });
});

test("reloan: verified repayment is enough, whatever the closure status", () => {
  const loan = { status: "DISBURSED", createdAt: daysAgo(60) };
  expect(reloan({ ...loan, fullyRepaid: true })).toBeNull();
  expect(reloan({ ...loan, status: "CLOSED" })).toBeNull();
  // Disbursed alone establishes nothing.
  expect(reloan(loan)?.kind).toBe("no-completed-loan");
  expect(reloan({ ...loan, fullyRepaid: false })?.kind).toBe("no-completed-loan");
  // The flag means nothing on an application that never paid out.
  expect(reloan({ ...loan, status: "APPROVED", fullyRepaid: true })?.kind).toBe("no-completed-loan");
});

test("reloan: a repaid loan does not bypass the 30-day restriction", () => {
  const repaid = { status: "DISBURSED", createdAt: daysAgo(90), fullyRepaid: true };
  expect(reloan(repaid, { status: "REJECTED", rejectedAt: daysAgo(3) })?.kind).toBe("cooldown");
  expect(reloan(repaid, { status: "HOLD", statusUpdatedAt: daysAgo(3) })?.kind).toBe("in-process");
});

test("a backend refusal is recognised by its code", () => {
  expect(isApplicationBlockedError(Object.assign(new Error("x"), { code: "APPLICATION_BLOCKED" }))).toBe(true);
  expect(isApplicationBlockedError(new Error("Network error"))).toBe(false);
  expect(isApplicationBlockedError(null)).toBe(false);
});

test("loans being repaid are no longer labelled In Process", () => {
  expect(formatApplicationStatus("PARTIALLY_PAID")).toBe("Partially Paid");
  expect(formatApplicationStatus("OVERDUE")).toBe("Overdue");
  expect(formatApplicationStatus("HOLD")).toBe("In Process");
});
