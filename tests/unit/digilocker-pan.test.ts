import { test, expect } from '@playwright/test';
import { apiClient } from '../../lib/api';
import { describeMissingPan, readAadhaarProfile, readAadhaarSnapshot, readPan, waitForPanDetails } from '../../lib/digilocker';

// These share one stubbed apiClient, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const AADHAAR = '999999990019';
const PAN = 'ABCDE1234F';

const profileWith = (panVerification?: unknown) => ({
  profile: {
    aadhaarVerification: {
      aadhaarNumber: AADHAAR,
      verified: true,
      eAadhaarFetchedAt: '2026-01-01T00:00:00Z',
    },
    ...(panVerification ? { panVerification } : {}),
  },
});

const stubProfile = (answers: unknown[]) => {
  let reads = 0;
  apiClient.getCompleteProfile = (async () =>
    answers[Math.min(reads++, answers.length - 1)]) as typeof apiClient.getCompleteProfile;
};

test('keeps reading until the PAN joins the Aadhaar', async () => {
  const first = readAadhaarProfile(profileWith())!;
  expect(first.panNumber).toBeUndefined();

  stubProfile([
    profileWith(),
    profileWith({ panNumber: PAN, verified: true }),
  ]);
  const details = await waitForPanDetails(first);
  expect(details).toMatchObject({ aadhaarNumber: AADHAAR, panNumber: PAN, panVerified: true });
});

test('returns the Aadhaar on its own when no PAN ever arrives', async () => {
  stubProfile([profileWith()]);
  const details = await waitForPanDetails(readAadhaarProfile(profileWith())!, () => false, {}, 1000);
  expect(details.aadhaarNumber).toBe(AADHAAR);
  expect(details.panNumber).toBeUndefined();
});

test('a PAN arriving counts as a change on an already verified Aadhaar', () => {
  const baseline = readAadhaarSnapshot(profileWith());
  const options = { baseline, requireChange: true };
  expect(readAadhaarProfile(profileWith(), options)).toBeNull();
  expect(
    readAadhaarProfile(profileWith({ panNumber: PAN, verified: true }), options),
  ).toMatchObject({ panNumber: PAN, panVerified: true });
});

const REFUSED = { saved: false, reason: 'PAN_NOT_LINKED', verified: false, panNumber: null, documentSaved: false };
const SAVED = { saved: true, reason: null, verified: true, panNumber: PAN, documentSaved: true };
const withDigilocker = (panDigilocker: unknown) => ({
  profile: { ...profileWith().profile, panDigilocker },
});

test('panDigilocker is read inside the profile, or beside it', () => {
  const expected = { panNumber: PAN, panVerified: true, panReason: null };
  expect(readPan(withDigilocker(SAVED))).toEqual(expected);
  expect(readPan({ ...profileWith(), panDigilocker: SAVED })).toEqual(expected);
  expect(readPan({ data: { ...profileWith(), panDigilocker: SAVED } })).toEqual(expected);
});

test('a leftover PAN_NOT_LINKED never hides a PAN verified elsewhere', () => {
  const res = {
    profile: {
      ...profileWith({ panNumber: PAN, verified: true }).profile,
      panDigilocker: REFUSED,
    },
  };
  expect(readPan(res)).toEqual({ panNumber: PAN, panVerified: true, panReason: null });
});

test('PAN not selected: the new refusal is reported before the full wait', async () => {
  const baseline = readAadhaarSnapshot(profileWith());
  stubProfile([withDigilocker(REFUSED)]);
  const startedAt = Date.now();
  const details = await waitForPanDetails(
    readAadhaarProfile(withDigilocker(REFUSED), { baseline })!, () => false, { baseline },
  );
  expect(details.panReason).toBe('PAN_NOT_LINKED');
  expect(Date.now() - startedAt).toBeLessThan(10_000);
});

test('retry: the old refusal is not reported, and the PAN is picked up when it lands', async () => {
  const baseline = readAadhaarSnapshot(withDigilocker(REFUSED));
  const first = readAadhaarProfile(withDigilocker(REFUSED), { baseline })!;
  expect(first.panReason).toBeUndefined();

  // More stale reads than it takes to believe a new refusal.
  stubProfile([...Array(4).fill(withDigilocker(REFUSED)), withDigilocker(SAVED)]);
  const details = await waitForPanDetails(first, () => false, { baseline });
  expect(details).toMatchObject({ panNumber: PAN, panVerified: true });
});

const TAKEN_MESSAGE = 'This PAN is already registered with another account.';
const TAKEN = {
  saved: false, reason: 'PAN_ALREADY_REGISTERED', message: TAKEN_MESSAGE, verified: false, panNumber: PAN,
};

test('PAN already registered: read from panDigilocker or data.pan, with its message', () => {
  const expected = {
    panNumber: PAN, panVerified: false, panReason: 'PAN_ALREADY_REGISTERED', panMessage: TAKEN_MESSAGE,
  };
  expect(readPan(withDigilocker(TAKEN))).toEqual(expected);
  expect(readPan({ data: { ...profileWith(), pan: TAKEN } })).toEqual(expected);
});

test('PAN already registered: reported again on a retry that gets the same answer', () => {
  const baseline = readAadhaarSnapshot(withDigilocker(TAKEN));
  const details = readAadhaarProfile(withDigilocker(TAKEN), { baseline })!;
  expect(details.panVerified).toBeUndefined();
  expect(describeMissingPan(details.panReason, details.panMessage)).toBe(TAKEN_MESSAGE);
  expect(describeMissingPan('PAN_ALREADY_REGISTERED')).toMatch(/already registered/);
});
