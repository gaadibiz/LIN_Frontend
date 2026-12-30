import { expect, test } from '@playwright/test';
import { apiClient } from '../../lib/api';
import { DocumentUploadError, uploadApplicationDocuments } from '../../lib/application-documents';

// These share one stubbed apiClient, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const file = (name: string, body = 'x') => new File([body], name);
const ALL = {
  aadhaar: file('aadhaar.pdf'),
  pan: file('pan.pdf'),
  salarySlip: file('slip.pdf'),
  bankStatement: file('bank.pdf'),
};

// Stubs the HTTP layer. `answer` decides what each path returns, or throws.
const stub = (answer: (path: string) => unknown = () => ({ success: true })) => {
  const paths: string[] = [];
  Object.assign(apiClient, {
    request: async (path: string) => {
      paths.push(path);
      return answer(path);
    },
  });
  return paths;
};

const AADHAAR = '/api/document/upload/AADHAAR';
const PAN = '/api/document/upload/PAN';
const SUBMIT = '/api/document/submit';

test('uploads Aadhaar, then PAN, then the rest', async () => {
  const paths = stub();
  await uploadApplicationDocuments(ALL);
  expect(paths).toEqual([AADHAAR, PAN, SUBMIT]);
});

test('stops at the first failure and says which document it was', async () => {
  for (const [failing, reached, label] of [
    [AADHAAR, [AADHAAR], 'Aadhaar card'],
    [PAN, [AADHAAR, PAN], 'PAN card'],
    [SUBMIT, [AADHAAR, PAN, SUBMIT], 'salary slip and bank statement'],
  ] as const) {
    const paths = stub((path) => {
      if (path === failing) throw new Error('File is unreadable');
      return { success: true };
    });
    const error = await uploadApplicationDocuments(ALL).catch((e) => e);
    expect(error).toBeInstanceOf(DocumentUploadError);
    expect(error.message).toContain(`${label} (File is unreadable)`);
    expect(paths).toEqual(reached);
  }
});

test('a 200 that reports a failure also stops', async () => {
  const paths = stub(() => ({ success: false, message: 'Rejected' }));
  await expect(uploadApplicationDocuments(ALL)).rejects.toThrow('Rejected');
  expect(paths).toEqual([AADHAAR]);
});

test('documents that were not chosen are skipped', async () => {
  const paths = stub();
  await uploadApplicationDocuments({ aadhaar: file('empty.jpg', ''), pan: undefined, bankStatement: ALL.bankStatement });
  expect(paths).toEqual([SUBMIT]);
});
