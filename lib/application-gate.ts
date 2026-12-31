// Answers one question for the whole app: may this user file a new loan application?
//
// Two rules can say no, and both run for REAPPLY_COOLDOWN_DAYS (currently 0, so neither
// blocks anybody):
//   1. In process — an application entered one of RESTRICTED_STATUSES (in process / on hold)
//      inside that window. Counted from when it entered that status.
//   2. Cooldown — their last application was rejected inside that window
//      (see lib/reapply-cooldown.ts).
//
// Any other status imposes no wait: a disbursed loan, for one, never blocks a fresh
// application here — whether it is granted is decided when that application is assessed.
//
// This is the frontend half. It reads the applications on the logged-in profile, so the
// backend must refuse a second application too, for other channels and anything that
// bypasses this UI. It does so by answering with code APPLICATION_BLOCKED_CODE.

import { getSubmittedApplications } from "./application-status";
import {
  REAPPLY_COOLDOWN_DAYS,
  getReapplyBlock,
  isRejectedApplication,
  reapplyBlockMessage,
  type ReapplyBlock,
  type RejectableApplication,
} from "./reapply-cooldown";

export type GateApplication = RejectableApplication & {
  loanAmount?: number | null;
  // Set by the backend once repayment has been verified, which can be well before Accounts
  // moves the loan to Closed. Absent means "not verified", never "repaid".
  fullyRepaid?: boolean | null;
};

// The statuses that hold back a fresh application for REAPPLY_COOLDOWN_DAYS, besides
// rejection. THIS LIST IS THE BUSINESS DECISION: add or remove a status here and every
// entry point follows. A status that is not listed imposes no restriction.
const ON_HOLD_STATUSES = new Set(["HOLD", "ON_HOLD"]);
const RESTRICTED_STATUSES = new Set([
  "PENDING",
  "SUBMITTED",
  "IN_PROCESS",
  "IN_PROGRESS",
  "PROCESSING",
  "UNDER_REVIEW",
  ...ON_HOLD_STATUSES,
]);

// "In Process", "in-process" and "IN_PROCESS" are the same status. A row with no status is
// a newly filed one, which the dashboard likewise shows as PENDING.
const normaliseStatus = (status: unknown): string =>
  String(status ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_") || "PENDING";

// Statuses past the review stage. Anything else is labelled "In Process" on the dashboard.
// That is only a label: RESTRICTED_STATUSES decides who has to wait.
const DECIDED_STATUSES = new Set([
  "APPROVED",
  "REJECTED",
  "DECLINED",
  "DISBURSED",
  "LIVE",
  "OVERDUE",
  "PARTIALLY_PAID",
  "CLOSED",
  "CANCELLED",
  "CANCELED",
  "WITHDRAWN",
  "COMPLETED",
  "SETTLED",
]);

export const IN_PROCESS_LABEL = "In Process";

// Repayment is only ever collected against a loan whose money has actually gone out —
// the backend marks those DISBURSED or COMPLETED. Everything else (still in process,
// approved but not yet paid out, rejected) has nothing to pay back yet, so the Repay Loan
// tab lists exactly the applications the dashboard shows as "Disbursed" or "Completed".
const REPAYABLE_STATUSES = new Set([
  "DISBURSED",
  "COMPLETED",
  "OVERDUE",
  "LIVE",
  "PARTIALLY_PAID",
]);

export function isRepayableApplication(
  application: GateApplication | null | undefined,
): boolean {
  if (!application) return false;
  return REPAYABLE_STATUSES.has(normaliseStatus(application.status));
}

// The loans Loan History offers a Finnaux sync for.
const SYNCABLE_STATUSES = new Set([
  "LIVE",
  "COMPLETED",
  "PARTIALLY_PAID",
  "CLOSED",
]);

export function isSyncableApplication(
  application: GateApplication | null | undefined,
): boolean {
  if (!application) return false;
  return SYNCABLE_STATUSES.has(normaliseStatus(application.status));
}

// A loan that ran its full course and is finished. Reloan is offered on the strength of a
// repaid loan, so "approved" and "disbursed" do not count: the money is still outstanding
// and that case is not yet evidence of anything. An applicant with no finished loan is
// offered Reapply instead — same form, but it is a fresh application, not a repeat one.
//
// Closure is entered by hand by Accounts, so a loan whose repayment the backend has verified
// counts as finished even while its status still says it is open.
const COMPLETED_STATUSES = new Set(["COMPLETED", "CLOSED", "SETTLED"]);

export function isCompletedApplication(
  application: GateApplication | null | undefined,
): boolean {
  if (!application) return false;
  if (application.fullyRepaid === true && isRepayableApplication(application)) {
    return true;
  }
  return COMPLETED_STATUSES.has(normaliseStatus(application.status));
}

// True when the profile carries at least one finished loan, i.e. the user qualifies for Reloan.
export function hasCompletedApplication(applications: unknown): boolean {
  return getSubmittedApplications<GateApplication>(applications).some(
    isCompletedApplication,
  );
}

// ---------------------------------------------------------------------------
// Reapply / Reloan eligibility
// ---------------------------------------------------------------------------
// The dashboard offers both, side by side, and they are NOT the same rule:
//
//   Reapply — file another application. Allowed unless the waiting period is running.
//   Reloan  — take a fresh loan on the strength of a finished one. On top of the
//             restriction, nothing may still be in process and at least one loan must be
//             finished: closed, or verified as fully repaid.
//
// Both are the frontend half of the rule. The backend must enforce the same thing for
// anything that bypasses this UI.

const DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * Why a customer may not reapply or reloan yet.
 *
 * Carries the applications behind the decision, not just a sentence, so the dashboard can
 * show it as a full panel — each application with its status and the date it was filed —
 * rather than a one-line alert the customer cannot act on.
 */
export interface EligibilityBlock {
  kind: "cooldown" | "in-process" | "no-completed-loan";
  title: string;
  message: string;
  // The applications that explain the block, newest first. Empty when nothing is pending.
  applications: GateApplication[];
  // Set when there is a wait: when the customer becomes eligible, and how long that is.
  availableFrom?: Date;
  daysRemaining?: number;
}

const parseDate = (value: unknown): Date | null => {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export function formatApplicationDate(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

// Newest first, so the panel lists the most recent application at the top.
const byNewest = (applications: GateApplication[]): GateApplication[] =>
  [...applications].sort(
    (a, b) =>
      (parseDate(b.createdAt)?.getTime() ?? 0) -
      (parseDate(a.createdAt)?.getTime() ?? 0),
  );

// The application the customer filed most recently, or null if they never filed one.
export function getLatestApplication(
  applications: unknown,
): GateApplication | null {
  const submitted = byNewest(
    getSubmittedApplications<GateApplication>(applications),
  );
  return submitted[0] ?? null;
}

export function getApplicationDate(
  application: GateApplication | null | undefined,
): Date | null {
  return parseDate(application?.createdAt);
}

const daysUntil = (target: Date, now: Date): number =>
  // Part of a day still counts as a day left to wait, so this never reads "0 days".
  Math.max(1, Math.ceil((target.getTime() - now.getTime()) / DAY_IN_MS));

/**
 * Why the customer may not reapply yet, or null when they may. The same restriction that
 * guards every other entry point, in the shape the dashboard panel displays.
 */
export function getReapplyEligibilityBlock(
  applications: unknown,
  now: Date = new Date(),
): EligibilityBlock | null {
  const block = getApplicationBlock(applications, now);
  if (!block) return null;

  if (block.kind === "in-process") {
    return {
      kind: "in-process",
      title: "Your loan application is already in process",
      message: applicationBlockMessage(block),
      applications: [block.application],
      availableFrom: block.availableFrom,
      daysRemaining: block.daysRemaining,
    };
  }

  return {
    kind: "cooldown",
    title: `You can apply again after ${REAPPLY_COOLDOWN_DAYS} days`,
    message: applicationBlockMessage(block),
    applications: byNewest(
      getSubmittedApplications<GateApplication>(applications).filter(
        isRejectedApplication,
      ),
    ),
    availableFrom: block.cooldown.reapplyFrom,
    daysRemaining: block.cooldown.daysRemaining,
  };
}

/**
 * Why the customer may not take a reloan, or null when they may.
 *
 * The waiting period applies here as well. Beyond it, one application still in process
 * blocks a reloan, whether they have one application or several. A customer with no completed loan has nothing to
 * reloan against and is pointed at Reapply instead.
 */
export function getReloanEligibilityBlock(
  applications: unknown,
  now: Date = new Date(),
): EligibilityBlock | null {
  const restriction = getReapplyEligibilityBlock(applications, now);
  if (restriction) return restriction;

  const submitted = getSubmittedApplications<GateApplication>(applications);
  const inProcess = byNewest(submitted.filter(isInProcessApplication));

  if (inProcess.length > 0) {
    const many = inProcess.length > 1;
    return {
      kind: "in-process",
      title: many
        ? "Your loan applications are still in process"
        : "Your loan application is still in process",
      message: many
        ? `You have ${inProcess.length} loan applications still being processed. A reloan can ` +
          "be taken once all of them have been completed."
        : "Our team is still processing the loan application you have already submitted. " +
          "A reloan can be taken once it has been completed.",
      applications: inProcess,
    };
  }

  if (!submitted.some(isCompletedApplication)) {
    return {
      kind: "no-completed-loan",
      title: "A reloan needs a completed loan",
      message:
        "A reloan is available once you have completed a loan with us. Until then, please " +
        "use Reapply to submit a new loan application.",
      applications: byNewest(submitted).slice(0, 1),
    };
  }

  return null;
}

export function isInProcessApplication(
  application: GateApplication | null | undefined,
): boolean {
  if (!application) return false;
  return !DECIDED_STATUSES.has(normaliseStatus(application.status));
}

// When the application entered the status it is in now. For in-process statuses updatedAt is
// not used: any edit to the row moves it, which would keep pushing the end date back. The
// filing date is the right fallback there, as filing is what puts it in process. An
// application is put on hold later than that, so for hold updatedAt is the closer guess.
function getStatusEnteredDate(application: GateApplication): Date | null {
  return (
    parseDate(application.statusUpdatedAt) ??
    (ON_HOLD_STATUSES.has(normaliseStatus(application.status))
      ? parseDate(application.updatedAt)
      : null) ??
    parseDate(application.createdAt)
  );
}

interface InProcessBlock {
  kind: "in-process";
  application: GateApplication;
  appliedOn: Date | null;
  availableFrom: Date;
  daysRemaining: number;
}

export type ApplicationBlock =
  | InProcessBlock
  | { kind: "cooldown"; cooldown: ReapplyBlock };

// The restricted application whose wait runs out last, or null if none is still running.
function getInProcessBlock(
  applications: unknown,
  now: Date,
): InProcessBlock | null {
  if (REAPPLY_COOLDOWN_DAYS <= 0) return null;

  let latest: InProcessBlock | null = null;

  for (const application of getSubmittedApplications<GateApplication>(
    applications,
  )) {
    if (!RESTRICTED_STATUSES.has(normaliseStatus(application.status))) continue;
    const since = getStatusEnteredDate(application);
    if (!since) continue;

    const availableFrom = new Date(
      since.getTime() + REAPPLY_COOLDOWN_DAYS * DAY_IN_MS,
    );
    if (now.getTime() >= availableFrom.getTime()) continue;
    if (latest && latest.availableFrom >= availableFrom) continue;

    latest = {
      kind: "in-process",
      application,
      appliedOn: getApplicationDate(application),
      availableFrom,
      daysRemaining: daysUntil(availableFrom, now),
    };
  }

  return latest;
}

// When both rules apply, the one that ends later is reported, so the date shown is always
// one the customer really can apply on.
export function getApplicationBlock(
  applications: unknown,
  now: Date = new Date(),
): ApplicationBlock | null {
  const inProcess = getInProcessBlock(applications, now);
  const cooldown = getReapplyBlock(applications, now);

  if (inProcess && (!cooldown || inProcess.availableFrom >= cooldown.reapplyFrom)) {
    return inProcess;
  }
  return cooldown ? { kind: "cooldown", cooldown } : null;
}

export function applicationBlockMessage(block: ApplicationBlock): string {
  if (block.kind === "cooldown") return reapplyBlockMessage(block.cooldown);
  return (
    "You already have a loan application in process. A new application can be submitted " +
    `from ${formatApplicationDate(block.availableFrom)}.`
  );
}

// Turns a raw backend status into something readable — "IN_PROCESS" -> "In Process".
export function formatApplicationStatus(
  status: string | null | undefined,
): string {
  const raw = String(status ?? "").trim();
  if (!raw) return IN_PROCESS_LABEL;

  const upper = normaliseStatus(raw);
  if (!DECIDED_STATUSES.has(upper)) return IN_PROCESS_LABEL;

  return upper
    .split(/[_\s]+/)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(" ");
}

// The error code the backend sends when it refuses an application under these same rules,
// e.g. because the customer applied through another channel.
export const APPLICATION_BLOCKED_CODE = "APPLICATION_BLOCKED";

export function isApplicationBlockedError(error: unknown): boolean {
  return (
    error instanceof ApplicationBlockedError ||
    (error as { code?: unknown } | null)?.code === APPLICATION_BLOCKED_CODE
  );
}

// Raised when an application is attempted while a block is active.
export class ApplicationBlockedError extends Error {
  readonly block: ApplicationBlock;

  constructor(block: ApplicationBlock) {
    super(applicationBlockMessage(block));
    this.name = "ApplicationBlockedError";
    this.block = block;
  }
}

// Reads the applications for whoever the stored auth token belongs to. Fails open on a
// network or auth error, and deliberately avoids apiClient — see the same note on
// getReapplyBlockForCurrentUser: a read like this must never be able to log a user out.
export async function getApplicationBlockForCurrentUser(): Promise<ApplicationBlock | null> {
  if (typeof window === "undefined") return null;

  const token = localStorage.getItem("authToken");
  if (!token) return null; // Anonymous: no account, so no application to be blocked by.

  try {
    const { config } = await import("./config");
    const response = await fetch(
      `${config.apiUrl.replace(/\/+$/, "")}/api/users/profile/complete`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      },
    );
    if (!response.ok) return null;

    const body = (await response.json()) as {
      profile?: { loanApplications?: unknown };
    } | null;
    return getApplicationBlock(body?.profile?.loanApplications);
  } catch (error) {
    console.error(
      "Could not check whether a new application is allowed",
      error,
    );
    return null;
  }
}

// Throws if the current user may not apply. Call before anything is written.
export async function assertCanApply(): Promise<void> {
  const block = await getApplicationBlockForCurrentUser();
  if (block) throw new ApplicationBlockedError(block);
}
