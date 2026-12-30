import { expect, test } from '@playwright/test';
import { apiClient } from '../../lib/api';
import { fetchDigilockerSession, isValidPanName, normalisePanName } from '../../lib/digilocker';

// These share one stubbed apiClient, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const AADHAAR = '999999990019';
const PAN = 'ABCDE1234F';
const PAN_NAME = 'RAVI KUMAR';

// Stubs the HTTP layer, so the real request body is what gets checked.
const send = async (verified?: { aadhaar?: boolean; pan?: boolean }) => {
  const bodies: Record<string, unknown>[] = [];
  Object.assign(apiClient, {
    request: async (_path: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return { url: 'https://digilocker.test/consent', requestId: 'r1' };
    },
  });
  return { result: await fetchDigilockerSession(AADHAAR, PAN, verified, PAN_NAME), bodies };
};

test('neither verified: both numbers and the PAN name are sent', async () => {
  const { bodies } = await send();
  expect(bodies).toEqual([{ aadhaarNumber: AADHAAR, panNumber: PAN, panName: PAN_NAME }]);
});

test('Aadhaar verified: only the PAN and its name are sent, and the session still knows the Aadhaar', async () => {
  const { bodies, result } = await send({ aadhaar: true });
  expect(bodies).toEqual([{ panNumber: PAN, panName: PAN_NAME }]);
  expect(result.session?.aadhaarNumber).toBe(AADHAAR);
});

test('PAN verified: only the Aadhaar is sent', async () => {
  const { bodies } = await send({ pan: true });
  expect(bodies).toEqual([{ aadhaarNumber: AADHAAR }]);
});

test('the PAN name is tidied, and must look like a name', () => {
  expect(normalisePanName('  ravi   kumar ')).toBe(PAN_NAME);
  for (const name of ['Ravi Kumar', "D'Souza A. B.", 'Anne-Marie']) {
    expect(isValidPanName(name)).toBe(true);
  }
  for (const name of ['', '   ', 'R', 'Ravi 2', PAN]) {
    expect(isValidPanName(name)).toBe(false);
  }
});

test('both verified: nothing is sent', async () => {
  const { bodies, result } = await send({ aadhaar: true, pan: true });
  expect(bodies).toEqual([]);
  expect(result.session).toBeNull();
});
