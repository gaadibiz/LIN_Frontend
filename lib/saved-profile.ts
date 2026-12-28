// Turns a complete-profile response into the values the personal-details step shows, for a
// customer who verified some or all of their details but never filed an application.

import { getSubmittedApplications } from "./application-status";
import { readPan, toIsoDate } from "./digilocker";

type Json = Record<string, unknown>;

const asRecord = (value: unknown): Json =>
  value && typeof value === "object" ? (value as Json) : {};

const text = (value: unknown): string =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";

export interface SavedDocument {
  fileName: string;
  // Null when the backend sent no usable link.
  url: string | null;
}

export interface SavedDetails {
  // Every field is "" when the profile does not have it.
  fields: {
    aadhaarNumber: string;
    panNumber: string;
    firstName: string;
    middleName: string;
    lastName: string;
    aadhaarName: string;
    dateOfBirth: string;
    gender: "" | "Male" | "Female";
    email: string;
    professionalEmail: string;
    addressLine: string;
    city: string;
    state: string;
    pinCode: string;
  };
  documents: { pan: SavedDocument | null; aadhaar: SavedDocument | null };
}

export const splitFullName = (fullName: string) => {
  const [firstName = "", ...rest] = fullName.trim().split(/\s+/);
  const lastName = rest.pop() ?? "";
  return { firstName, middleName: rest.join(" "), lastName };
};

const readGender = (value: unknown): "" | "Male" | "Female" => {
  const gender = text(value).toUpperCase();
  if (gender === "MALE" || gender === "M") return "Male";
  if (gender === "FEMALE" || gender === "F") return "Female";
  return "";
};

// Newest upload of the given types. Links are shown to the customer, so https only.
const findDocument = (documents: unknown, types: string[]): SavedDocument | null => {
  const [latest] = (Array.isArray(documents) ? documents : [])
    .map(asRecord)
    .filter((doc) => types.includes(text(doc.docType).toUpperCase()))
    .sort((a, b) => text(b.uploadedAt).localeCompare(text(a.uploadedAt)));
  if (!latest) return null;
  const url = text(latest.fileUrl);
  return {
    fileName: text(latest.fileName) || text(latest.docType),
    url: url.startsWith("https://") ? url : null,
  };
};

const locateProfile = (res: unknown): Json => {
  const root = asRecord(res);
  const data = asRecord(root.data);
  return asRecord(root.profile ?? data.profile ?? root.data);
};

/** True only when the profile was read and holds no submitted application. */
export const hasNoApplications = (res: unknown): boolean => {
  const { loanApplications } = locateProfile(res);
  return (
    Array.isArray(loanApplications) &&
    getSubmittedApplications(loanApplications).length === 0
  );
};

/** What the personal-details step should show, or null once an application was filed. */
export const readSavedDetails = (res: unknown): SavedDetails | null => {
  if (!hasNoApplications(res)) return null;

  const profile = locateProfile(res);
  const aadhaar = asRecord(profile.aadhaarVerification);
  const address = asRecord(profile.address);
  const aadhaarName = text(aadhaar.name);

  return {
    fields: {
      aadhaarNumber: text(aadhaar.aadhaarNumber).replace(/\D/g, ""),
      // Shown even when unverified; the form still asks for it to be verified.
      panNumber: (readPan(res).panNumber ?? "").toUpperCase(),
      ...splitFullName(text(profile.name) || aadhaarName),
      aadhaarName,
      dateOfBirth: toIsoDate(aadhaar.dob) ?? toIsoDate(profile.dob) ?? "",
      gender: readGender(aadhaar.gender) || readGender(profile.gender),
      email: text(profile.email),
      professionalEmail: text(profile.professionalEmail),
      addressLine:
        text(address.currentAddress) ||
        text(address.permanentAddress) ||
        text(aadhaar.address),
      city: text(address.city),
      state: text(address.state),
      pinCode: text(address.postalCode),
    },
    documents: {
      pan: findDocument(profile.documents, ["DIGILOCKER_PAN", "PAN"]),
      aadhaar: findDocument(profile.documents, ["DIGILOCKER_AADHAAR", "AADHAAR"]),
    },
  };
};
