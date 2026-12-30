// No loan application is filed unless the customer's record says both documents are verified:
// aadhaarVerification.verified and panVerification.verified. What the form believes is not
// enough, so the profile is read again at submit time.
//
// This is the frontend half. The backend must refuse an unverified application too.

import { apiClient } from "./api";
import { getUnverifiedDocuments, type KycDocument } from "./digilocker";

export class KycNotVerifiedError extends Error {
  /** Empty when the record could not be read. */
  readonly unverified: KycDocument[];

  constructor(unverified: KycDocument[]) {
    super(
      unverified.length > 0
        ? `Your ${unverified.join(" and ")} ${unverified.length > 1 ? "are" : "is"} not verified. ` +
            "Please complete verification before submitting your application."
        : "We could not confirm your Aadhaar and PAN verification. Please try again.",
    );
    this.name = "KycNotVerifiedError";
    this.unverified = unverified;
  }
}

/** Throws unless both documents are verified on the record. A failed read also throws. */
export async function assertKycVerified(): Promise<void> {
  let profile: unknown;
  try {
    profile = await apiClient.getCompleteProfile();
  } catch (error) {
    console.error("Could not read the verification record", error);
    throw new KycNotVerifiedError([]);
  }
  const unverified = getUnverifiedDocuments(profile);
  if (unverified.length > 0) throw new KycNotVerifiedError(unverified);
}
