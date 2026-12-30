import { test, expect } from '@playwright/test';
import { apiClient } from '../../lib/api';
import { getUnverifiedDocuments, isKycVerified, readAadhaarProfile } from '../../lib/digilocker';
import { assertKycVerified, KycNotVerifiedError } from '../../lib/kyc-gate';

// These share one stubbed apiClient, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const AADHAAR = '999999990019';
const PAN = 'ABCDE1234F';

const profileWith = (aadhaarVerified?: unknown, panVerified?: unknown, extra = {}) => ({
  profile: {
    aadhaarVerification: {
      aadhaarNumber: AADHAAR,
      verified: aadhaarVerified,
      name: 'Test Person',
      dob: '01/01/1990',
      eAadhaarFetchedAt: '2026-01-01T00:00:00Z',
    },
    panVerification: { panNumber: PAN, verified: panVerified },
    ...extra,
  },
});

const stub = (answer: () => unknown) => {
  apiClient.getCompleteProfile = (async () => answer()) as typeof apiClient.getCompleteProfile;
};

test('both records verified: allowed', async () => {
  expect(isKycVerified(profileWith(true, true))).toBe(true);
  stub(() => profileWith(true, true));
  await assertKycVerified();
});

test('either record unverified or absent: refused, naming the document', async () => {
  expect(getUnverifiedDocuments(profileWith(false, true))).toEqual(['Aadhaar']);
  expect(getUnverifiedDocuments(profileWith(true, false))).toEqual(['PAN']);
  expect(getUnverifiedDocuments(profileWith())).toEqual(['Aadhaar', 'PAN']);
  expect(getUnverifiedDocuments({ profile: {} })).toEqual(['Aadhaar', 'PAN']);
  expect(getUnverifiedDocuments(null)).toEqual(['Aadhaar', 'PAN']);

  stub(() => profileWith(true, false));
  const error = await assertKycVerified().catch((e) => e);
  expect(error).toBeInstanceOf(KycNotVerifiedError);
  expect(error.unverified).toEqual(['PAN']);
  expect(error.message).toContain('Your PAN is not verified');
});

test("DigiLocker's own verified flag does not stand in for the record", () => {
  const digilocker = { panDigilocker: { verified: true, panNumber: PAN } };
  expect(getUnverifiedDocuments(profileWith(true, false, digilocker))).toEqual(['PAN']);
  expect(getUnverifiedDocuments(profileWith(true, undefined, digilocker))).toEqual(['PAN']);
});

test('a profile that cannot be read is refused', async () => {
  stub(() => {
    throw new Error('network');
  });
  const error = await assertKycVerified().catch((e) => e);
  expect(error).toBeInstanceOf(KycNotVerifiedError);
  expect(error.unverified).toEqual([]);
});

test('a fetched e-Aadhaar is not accepted until the record is verified', () => {
  expect(readAadhaarProfile(profileWith(false, true))).toBeNull();
  expect(readAadhaarProfile(profileWith(true, true))?.aadhaarNumber).toBe(AADHAAR);
});
