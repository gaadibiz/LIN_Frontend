import { expect, test } from "@playwright/test";
import { hasNoApplications, readSavedDetails } from "../../lib/saved-profile";

// Same shape as a real response, with made-up personal data.
const response = (overrides: object = {}) => ({
  profile: {
    name: "ASHA RANI VERMA",
    email: null,
    professionalEmail: null,
    dob: "1995-04-09T00:00:00.000Z",
    gender: "FEMALE",
    panDigilocker: null,
    aadhaarVerification: {
      aadhaarNumber: "999999990019",
      verified: true,
      name: "ASHA RANI VERMA",
      dob: "1995-04-09",
      gender: "FEMALE",
      address: "AADHAAR ADDRESS",
    },
    panVerification: { panNumber: "ABCDE1234F", verified: false },
    address: {
      city: "PUNE",
      state: "MAHARASHTRA",
      postalCode: "411001",
      currentAddress: null,
      permanentAddress: "FLAT 1 TEST ROAD",
    },
    documents: [
      { docType: "DIGILOCKER_PAN", fileName: "old.pdf", fileUrl: "https://x.test/old.pdf", uploadedAt: "2026-12-01T00:00:00Z" },
      { docType: "DIGILOCKER_PAN", fileName: "new.pdf", fileUrl: "https://x.test/new.pdf", uploadedAt: "2026-12-02T00:00:00Z" },
      { docType: "DIGILOCKER_AADHAAR", fileName: "a.jpg", fileUrl: "javascript:alert(1)", uploadedAt: "2026-12-01T00:00:00Z" },
    ],
    loanApplications: [],
    ...overrides,
  },
});

test("no application: every saved detail is returned, unverified PAN included", () => {
  expect(readSavedDetails(response())).toEqual({
    fields: {
      aadhaarNumber: "999999990019",
      panNumber: "ABCDE1234F",
      firstName: "ASHA",
      middleName: "RANI",
      lastName: "VERMA",
      aadhaarName: "ASHA RANI VERMA",
      dateOfBirth: "1995-04-09",
      gender: "Female",
      email: "",
      professionalEmail: "",
      addressLine: "FLAT 1 TEST ROAD",
      city: "PUNE",
      state: "MAHARASHTRA",
      pinCode: "411001",
    },
    documents: {
      pan: { fileName: "new.pdf", url: "https://x.test/new.pdf" },
      aadhaar: { fileName: "a.jpg", url: null },
    },
  });
});

test("a submitted application, or an unreadable list, returns nothing", () => {
  expect(readSavedDetails(response({ loanApplications: [{ id: 1 }] }))).toBeNull();
  expect(hasNoApplications(response({ loanApplications: undefined }))).toBe(false);
  expect(hasNoApplications(null)).toBe(false);
});

test("a draft is not an application", () => {
  expect(hasNoApplications(response({ loanApplications: [{ id: 1, submitted: false }] }))).toBe(true);
});

test("missing sections come back blank", () => {
  const saved = readSavedDetails({ profile: { loanApplications: [] } })!;
  expect(Object.values(saved.fields).every((value) => value === "")).toBe(true);
  expect(saved.documents).toEqual({ pan: null, aadhaar: null });
});
