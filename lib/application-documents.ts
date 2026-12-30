import { apiClient } from "./api";

export interface ApplicationDocuments {
  aadhaar?: unknown;
  pan?: unknown;
  salarySlip?: unknown;
  bankStatement?: unknown;
}

/** A document the backend did not accept. The application must not be filed after this. */
export class DocumentUploadError extends Error {
  constructor(document: string, reason?: string) {
    super(
      `We could not upload your ${document}${reason ? ` (${reason})` : ""}. ` +
        "Your application has not been submitted. Please try again.",
    );
    this.name = "DocumentUploadError";
  }
}

// The form holds empty placeholder files for documents that were never chosen.
const isChosenFile = (value: unknown): value is File =>
  value instanceof File && value.size > 0;

async function upload(
  document: string,
  send: () => Promise<{ success?: boolean; message?: string } | undefined>,
): Promise<void> {
  let response;
  try {
    response = await send();
  } catch (error) {
    console.error(`Failed to upload the ${document}`, error);
    const reason = error instanceof Error ? error.message : "";
    // "HTTP error! status: 500" means nothing to a customer.
    throw new DocumentUploadError(
      document,
      /^HTTP error!/i.test(reason) ? undefined : reason,
    );
  }
  // A 200 can still carry a refusal.
  if (response?.success === false) {
    throw new DocumentUploadError(document, response.message);
  }
}

/**
 * Uploads the documents one at a time: Aadhaar, then PAN, then salary slip and bank
 * statement together. Stops at the first failure by throwing, so the KYC call that files
 * the application must come after this and only runs once every document is in.
 */
export async function uploadApplicationDocuments(
  documents: ApplicationDocuments,
  onStage: (stage: string) => void = () => {},
): Promise<void> {
  const { aadhaar, pan, salarySlip, bankStatement } = documents;

  if (isChosenFile(aadhaar)) {
    onStage("Uploading your Aadhaar card...");
    await upload("Aadhaar card", () => apiClient.uploadDocument("AADHAAR", aadhaar));
  }

  if (isChosenFile(pan)) {
    onStage("Uploading your PAN card...");
    await upload("PAN card", () => apiClient.uploadDocument("PAN", pan));
  }

  const formData = new FormData();
  const names: string[] = [];
  if (isChosenFile(salarySlip)) {
    formData.append("salarySlips", salarySlip);
    names.push("salary slip");
  }
  if (isChosenFile(bankStatement)) {
    formData.append("bankStatements", bankStatement);
    names.push("bank statement");
  }
  if (names.length > 0) {
    const label = names.join(" and ");
    onStage(`Uploading your ${label}...`);
    await upload(label, () => apiClient.submitDocuments(formData));
  }
}
