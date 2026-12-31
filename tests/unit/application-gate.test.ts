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

for (const status of ["PENDING", "IN_PROCESS", "In Process", "in-process", "HOLD", "On Hold", "REJECTED", "DECLINED", null]) {
  test(`status ${status} imposes no wait, even on the same day`, () => {
    const applications = [{ status, createdAt: daysAgo(0) }];
    expect(getApplicationBlock(applications, NOW)).toBeNull();
    expect(getReapplyEligibilityBlock(applications, NOW)).toBeNull();
  });
}

test("a device clock running behind the server does not create a wait", () => {
  expect(block({ status: "REJECTED", rejectedAt: daysAgo(-0.01) })).toBeNull();
  expect(block({ status: "PENDING", createdAt: daysAgo(-0.01) })).toBeNull();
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

test("reloan: a recent rejection does not block, an application in process still does", () => {
  const repaid = { status: "DISBURSED", createdAt: daysAgo(90), fullyRepaid: true };
  expect(reloan(repaid, { status: "REJECTED", rejectedAt: daysAgo(0) })).toBeNull();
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
