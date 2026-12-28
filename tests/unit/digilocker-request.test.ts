import { expect, test } from '@playwright/test';
import { apiClient } from '../../lib/api';
import { fetchDigilockerSession } from '../../lib/digilocker';

// These share one stubbed apiClient, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const AADHAAR = '999999990019';
const PAN = 'ABCDE1234F';

// Stubs the HTTP layer, so the real request body is what gets checked.
const send = async (verified?: { aadhaar?: boolean; pan?: boolean }) => {
  const bodies: Record<string, unknown>[] = [];
  Object.assign(apiClient, {
    request: async (_path: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return { url: 'https://digilocker.test/consent', requestId: 'r1' };
    },
  });
  return { result: await fetchDigilockerSession(AADHAAR, PAN, verified), bodies };
};

test('neither verified: both numbers are sent', async () => {
  const { bodies } = await send();
  expect(bodies).toEqual([{ aadhaarNumber: AADHAAR, panNumber: PAN }]);
});

test('Aadhaar verified: only the PAN is sent, and the session still knows the Aadhaar', async () => {
  const { bodies, result } = await send({ aadhaar: true });
  expect(bodies).toEqual([{ panNumber: PAN }]);
  expect(result.session?.aadhaarNumber).toBe(AADHAAR);
});

test('PAN verified: only the Aadhaar is sent', async () => {
  const { bodies } = await send({ pan: true });
  expect(bodies).toEqual([{ aadhaarNumber: AADHAAR }]);
});

test('both verified: nothing is sent', async () => {
  const { bodies, result } = await send({ aadhaar: true, pan: true });
  expect(bodies).toEqual([]);
  expect(result.session).toBeNull();
});
