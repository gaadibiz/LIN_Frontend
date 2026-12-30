/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useCallback } from 'react';
import { useScrollToTop } from './useScrollToTop';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api';
import { SignupFormData } from '@/lib/signup-schemas';
import { submitLeadToKylas } from '@/lib/kylas';
import { getClientIp } from '@/lib/getClientIP';
import {
  assertCanApply,
  getApplicationBlockForCurrentUser,
  isApplicationBlockedError,
  type ApplicationBlock,
} from '@/lib/application-gate';
import { assertKycVerified, KycNotVerifiedError } from '@/lib/kyc-gate';
import { hasNoApplications } from '@/lib/saved-profile';
import { DocumentUploadError, uploadApplicationDocuments } from '@/lib/application-documents';

/** Why this user may not apply, and the Aadhaar their application number is built from. */
export interface BlockedApplication {
  block: ApplicationBlock;
  aadhaarNumber: string;
}

interface UseSignupReturn {
  currentStep: number;
  formData: SignupFormData;
  isLoading: boolean;
  /** What the final submit is doing right now, for the loader. Null when not submitting. */
  submitStage: string | null;
  error: string | null;
  /** Set when the user may not apply. The page shows a notice in place of the form. */
  blockedApplication: BlockedApplication | null;
  setBlockedApplication: (blocked: BlockedApplication | null) => void;
  applicationId: number | null;
  applicationCreatedAt: string | null;
  setCurrentStep: (step: number) => void;
  updateFormData: (step: keyof SignupFormData, data: any) => void;
  submitStep: (step: number, data: any) => Promise<boolean>;
  resetForm: () => void;
}

// Raised when the KYC API is about to be called without a validated Aadhaar.
class AadhaarRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AadhaarRequiredError';
  }
}

// Helper to create empty file placeholder
const createEmptyFile = (name: string, type: string): File => {
  const blob = new Blob([], { type });
  return new File([blob], name, { type });
};

const initialFormData: SignupFormData = {
  phoneVerification: { phoneNumber: "", otp: "" as string | undefined },
  personalDetails: {
    panNumber: "", firstName: "", lastName: undefined, dateOfBirth: "", gender: "Male" as "Male" | "Female",
    middleName: "", email: "", professionalEmail: "", aadhaarNumber: "", aadhaarName: "", panImage: undefined as unknown as File, aadhaarImage: undefined as unknown as File, salarySlipImage: undefined as unknown as File, bankStatementImage: undefined as unknown as File,
    consentOne: true, consentTwo: true,
    addressLine: "", state: "", city: "", pinCode: ""
  },
  basicDetails: {
    loanAmount: 0, purposeOfLoan: "",
    companyName: "", professionName: "",
    companyAddress: "", monthlyIncome: 0,
    jobStability: "" as "Very unstable" | "Somewhat unstable" | "Neutral / moderate" | "Stable" | "Very stable",
    currentAddress: "",
    permanentAddress: "", addressProof: undefined, pinCode: "",
    occupation: "", monthlySalaryRange: "", salaryReceivedIn: "", city: ""
  },
  documentVerification: {
    payslipFile: createEmptyFile("payslip.pdf", "application/pdf"),
    bankStatementFile: createEmptyFile("bankstatement.pdf", "application/pdf"),
    panImage: createEmptyFile("pan.jpg", "image/jpeg"),
    aadhaarImage: createEmptyFile("aadhaar.jpg", "image/jpeg")
  },
  aadhaarOtp: { aadhaarOtp: "" },
  photoAndLocationSchema: {
    photoFile: createEmptyFile("photo.jpg", "image/jpeg"),
    autoDetectLocation: false,
    location: ""
  }
};

// The optional address fields collected on the personal-details step. Every one of them
// may be absent — the applicant is allowed to skip the whole block.
interface PersonalAddressFields {
  addressLine?: string;
  state?: string;
  city?: string;
  pinCode?: string;
}

export function useSignup(): UseSignupReturn {
  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState<SignupFormData>(initialFormData);
  const [isLoading, setIsLoading] = useState(false);
  const [submitStage, setSubmitStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blockedApplication, setBlockedApplication] = useState<BlockedApplication | null>(null);
  const [applicationId, setApplicationId] = useState<number | null>(null);
  const [applicationCreatedAt, setApplicationCreatedAt] = useState<string | null>(null);
  const router = useRouter();

  // Every component using this hook scrolls to top automatically on step change
  useScrollToTop([currentStep]);

  const updateFormData = useCallback((step: keyof SignupFormData, data: any) => {
    setFormData(prev => ({ ...prev, [step]: data }));
  }, []);

  const submitStep = useCallback(async (step: number, data: any): Promise<boolean> => {
    setIsLoading(true);
    setError(null);

    // Creates the loan application out of the eligibility answers. This is called from the
    // final submit of every flow and nowhere else, which is what makes an application row
    // proof that the user pressed Apply Now with the whole form filled in. Anyone who
    // drops out earlier leaves a CRM lead behind, but no application.
    //
    // submitKYC is the ONLY call in the app that carries the `submitted` flag — the
    // eligibility check, OTP verification, user registration and document upload all send
    // no such field, so the backend has a single unambiguous "application filed" signal.
    // Folds the optional current-address block from the personal-details step into the
    // values the application is built from, so it reaches the backend on the KYC call
    // (POST /api/kyc) — currentAddress / currentCity / currentState / currentPostalCode.
    //
    // Every field may be blank, so each only overrides what the eligibility step already
    // collected when the applicant actually typed something: a skipped field must never
    // blank out a value that is already known.
    //
    // Both flows that render Step2PersonalDetails go through here — signup (case 2) and
    // apply-now (case 7) — so the address is sent from either one.
    const withCurrentAddress = (
      basicDetails: unknown,
      personalDetails: PersonalAddressFields | undefined,
    ) => {
      const base = (basicDetails ?? {}) as Record<string, unknown>;
      return {
        ...base,
        currentAddress: personalDetails?.addressLine || base.currentAddress || "",
        city: personalDetails?.city || base.city || "",
        state: personalDetails?.state || base.state || "",
        pinCode: personalDetails?.pinCode || base.pinCode || "",
      };
    };

    const createApplication = async (basicDetails: any, aadhaarNumber?: string) => {
      // The KYC API is only ever hit with a validated Aadhaar in hand. Every caller
      // runs verifyAndSaveAadhaar first; this is the structural backstop so a future
      // call site cannot reintroduce an application row with no Aadhaar on it.
      const cleanAadhaar = String(aadhaarNumber ?? '').replace(/\D/g, '');
      if (cleanAadhaar.length !== 12) {
        throw new AadhaarRequiredError(
          'Your Aadhaar must be verified before the application can be submitted.'
        );
      }

      // Last line of defence. Every flow that files an application funnels through here,
      // so nothing can report submitted: true while another application is still in
      // process, or inside the 30-day cooldown after a rejection.
      await assertCanApply();
      await assertKycVerified();

      const monthlyIncome = Number(basicDetails.monthlyIncome) || Number(basicDetails.monthlySalaryRange) || 30000;

      let employmentType = "OTHER";
      let companyName = basicDetails.companyName || "Self";
      if (basicDetails.occupation === "Salaried") {
        employmentType = "SALARIED";
        // Fixed: Prevents backend 400 error
        if (!basicDetails.companyName || basicDetails.companyName === "Self") companyName = "Not Provided";
      } else if (basicDetails.occupation === "Self Employed") {
        employmentType = "SELF_EMPLOYED";
        if (!basicDetails.companyName) companyName = "Self";
      }

      setSubmitStage("Finalising your application...");
      const response = await apiClient.submitKYC({
        companyName,
        companyAddress: basicDetails.companyAddress || basicDetails.city || "Not Provided",
        monthlyIncome,
        stability: basicDetails.jobStability || "Stable",
        currentAddress: basicDetails.currentAddress || "",
        currentAddressType: basicDetails.currentAddressType || "Rented",
        permanentAddress: basicDetails.permanentAddress || "",
        currentCity: basicDetails.city || "",
        currentState: basicDetails.state || "",
        currentPostalCode: basicDetails.pinCode || "",
        loanAmount: basicDetails.loanAmount || 0,
        purpose: basicDetails.purposeOfLoan || "Other",
        employmentType,
        ipAddress: basicDetails.ipAddress || (await getClientIp()),
        // Carried on the application payload itself. The Aadhaar is verified and saved to
        // the profile just before this call, but sending it here too means the application
        // row can never be written without the number attached.
        aadhaarNumber: cleanAadhaar,
        submitted: true,
      });
      // A 200 can still carry a refusal.
      if (response?.success === false) {
        throw new Error(response.message || 'Your application could not be submitted. Please try again.');
      }

      const application = (response as any)?.data?.application;
      if (application) {
        setApplicationId(application.id);
        setApplicationCreatedAt(application.createdAt);
      }
      return application;
    };

    // Aadhaar is a hard requirement, not a best-effort sync. Backend reported applications
    // landing in the DB with no Aadhaar number, because this call used to run AFTER the
    // application was already created with submitted: true, and swallowed every failure.
    // Now it runs BEFORE createApplication and throws, so an application is never filed
    // unless the Aadhaar has actually been accepted and stored.
    const verifyAndSaveAadhaar = async (rawAadhaar: unknown): Promise<string> => {
      const cleanAadhaar = String(rawAadhaar ?? '').replace(/\D/g, '');

      if (cleanAadhaar.length !== 12) {
        throw new Error('A valid 12-digit Aadhaar number is required to submit your application.');
      }

      try {
        // The backend authController hits the Surepass Aadhaar Validation API and
        // persists the number against the user profile.
        const res = await apiClient.verifyAadhaarOtp(cleanAadhaar, "261102");
        if (res && res.success === false) {
          throw new Error(res.message || 'Aadhaar verification failed.');
        }
      } catch (aadhaarErr: any) {
        const msg = String(aadhaarErr?.message || '').toLowerCase();
        // A returning applicant's Aadhaar is already on the profile. The backend refuses
        // to write it twice, but it IS stored — that is a pass, not a failure.
        if (msg.includes('already verified') || msg.includes('already validated')) {
          return cleanAadhaar;
        }
        console.error("Aadhaar Verification Error: ", aadhaarErr);
        throw new Error(
          aadhaarErr?.message
            ? `Aadhaar verification failed: ${aadhaarErr.message}`
            : 'We could not verify your Aadhaar number. Please check it and try again.'
        );
      }

      return cleanAadhaar;
    };

    try {
      switch (step) {
        case 1:
          if (!data.otp) {
            // Request OTP
            await apiClient.requestPhoneOtp(data.phoneNumber);
            return true;
          } else {
            // Verify OTP
            const response = await apiClient.verifyPhoneOtp(data.phoneNumber, data.otp);
            if (response.token) {
              apiClient.setToken(response.token);
            }
            // Same-number gate: the token now identifies the account behind this phone
            // number, so someone whose case is still in process — or who was rejected
            // inside the cooldown — is stopped here, before refilling the whole form.
            // Their number did verify, so they move on to step 2, which shows the notice.
            const block = await getApplicationBlockForCurrentUser();
            if (block) {
              const res = await apiClient.getCompleteProfile().catch(() => null);
              setBlockedApplication({
                block,
                aadhaarNumber: (res as any)?.profile?.aadhaarVerification?.aadhaarNumber || '',
              });
              // So a refresh starts again at step 1, where another number can be entered.
              apiClient.clearToken();
              setCurrentStep(2);
              return false;
            }

            // Smart routing: complete users go to login, incomplete users continue signup.
            // So do complete users who never filed an application — the dashboard would turn
            // them away. If the profile cannot be read, they go to login as before.
            if (
              (response as any).isProfileComplete &&
              !hasNoApplications(await apiClient.getCompleteProfile().catch(() => null))
            ) {
              apiClient.clearToken();
              toast.error('Your profile is already complete. Please login to apply.');
              setTimeout(() => {
                router.push('/login');
              }, 1500);
              return false;
            }
            
            // CRM Integration: Create initial lead
            const leadId = await submitLeadToKylas(formData.personalDetails, data.phoneNumber, formData.basicDetails);
            if (leadId) {
              updateFormData('kylasLeadId', leadId);
            }
            
            return true;
          }

        case 2:
          setSubmitStage("Checking your details...");
          // === STAGE 0a: may this user apply at all? ===
          // Ahead of the PAN gate because it must not register a user or push a lead for
          // someone who is not allowed to apply yet.
          await assertCanApply();
          await assertKycVerified();

          // === STAGE 0: PAN gate ===
          // A PAN belonging to another account rejects the whole application, so it is
          // checked before anything reports submitted: true. The PAN endpoint works
          // without a registered profile (Step2PersonalDetails already calls it while the
          // user is still typing), so running it first is safe.
          if (data.panNumber) {
            try {
              await apiClient.verifyPan(data.panNumber);
            } catch (panErr: any) {
              console.error("PAN Background Sync Error: ", panErr);
              if (panErr.message?.toLowerCase().includes('already registered') || panErr.message?.toLowerCase().includes('another account')) {
                throw new Error('This PAN number is already registered with another account.');
              }
            }
          }

          // === STAGE 1: Register User ===
          const name = `${data.firstName} ${data.middleName ? data.middleName + ' ' : ''}${data.lastName}`.trim();
          const cleanerPhone = formData.phoneVerification.phoneNumber.replace(/\D/g, '');
          const uniqueEmail = data.email || `user${cleanerPhone}@loaninneed.com`;

          await apiClient.registerUser({
            name,
            dob: data.dateOfBirth,
            gender: data.gender,
            email: uniqueEmail,
            password: "Password@123",  // Dummy password
            professionalEmail: data.professionalEmail || undefined,
          });

          // CRM Integration: Push lead after successful user creation
          submitLeadToKylas(data, formData.phoneVerification.phoneNumber, formData.basicDetails, formData.kylasLeadId);

          // === STAGE 2: Verify & save the Aadhaar number ===
          // Runs BEFORE the application is created. Throws on any failure, so a row can
          // never reach the DB carrying submitted: true with the Aadhaar missing.
          const verifiedAadhaar2 = await verifyAndSaveAadhaar(data.aadhaarNumber);

          // === STAGE 3: Upload the documents: Aadhaar, PAN, then salary slip and statement ===
          await uploadApplicationDocuments({
            aadhaar: data.aadhaarImage,
            pan: data.panImage,
            salarySlip: data.salarySlipImage,
            bankStatement: data.bankStatementImage,
          }, setSubmitStage);

          // === STAGE 4: Create the application (final submit of the signup flow) ===
          // Only reached once every document is in. A failure here is shown to the user:
          // without this call there is no application.
          await createApplication(
            withCurrentAddress(formData.basicDetails, data),
            verifiedAadhaar2,
          );

          return true;

        case 3:
          // Eligibility passed in the apply-now / reloan flow. Deliberately creates NO
          // application: PAN, Aadhaar and the documents are still missing, and the user may
          // close the tab here. All this step leaves behind is a CRM lead, so the drop-off
          // is still visible to the team.
          const leadId3 = await submitLeadToKylas(formData.personalDetails, formData.phoneVerification?.phoneNumber || "", data);
          if (leadId3) {
             updateFormData('kylasLeadId', leadId3);
          }

          return true;

        case 4:
          setSubmitStage("Checking your details...");
          // Nothing is uploaded for an applicant who is not allowed to apply.
          await assertCanApply();
          await assertKycVerified();

          // Submit documents (salary slips and bank statements) (Used by apply-now flow)
          if (!data.bankStatementFile || !(data.bankStatementFile instanceof File) || data.bankStatementFile.size === 0) {
            throw new Error('Please upload your bank statement');
          }

          // Aadhaar first: the KYC API is not called at all unless it validates.
          const verifiedAadhaar4 = await verifyAndSaveAadhaar(
            formData.personalDetails?.aadhaarNumber,
          );

          await uploadApplicationDocuments({
            aadhaar: data.aadhaarImage,
            pan: data.panImage,
            salarySlip: data.payslipFile,
            bankStatement: data.bankStatementFile,
          }, setSubmitStage);

          // Final step of the apply-now / dashboard flow: every document is uploaded, so
          // the application gets created and submitted in one go. `data` here is the
          // document upload, so the address comes from the personal details already saved
          // on the form — a no-op when this user never filled that block in.
          await createApplication(
            withCurrentAddress(formData.basicDetails, formData.personalDetails),
            verifiedAadhaar4,
          );
          return true;

        case 5:
          // Legacy standalone Aadhaar-OTP step — unreachable in the current flow. It used to
          // POST the literal string "skipped-in-new-flow" as the Aadhaar number, which would
          // write junk into the Aadhaar column if this step were ever wired back up. It now
          // goes through the same guard as every other flow: a real 12-digit number or nothing.
          await verifyAndSaveAadhaar(data.aadhaarNumber);
          return true;

        case 6:
          // Submit selfie and location data
          // First, upload selfie if available
          if (!data.photoFile || !(data.photoFile instanceof File) || data.photoFile.size === 0) {
            throw new Error('Please upload your photo');
          }
          await apiClient.uploadSelfie(data.photoFile);

          // Then submit location data if auto-detected
          if (data.autoDetectLocation && data.location) {
            // Parse location from string format "latitude, longitude"
            const coords = data.location.split(',').map((coord: string) => parseFloat(coord.trim()));
            const [latitude, longitude] = coords;

            if (!isNaN(latitude) && !isNaN(longitude) && latitude !== 0 && longitude !== 0) {
              await apiClient.submitLocation({
                latitude,
                longitude,
                placeName: data.location,
              });
            } else {
              throw new Error('Invalid location data. Please enable location permissions.');
            }
          } else {
            throw new Error('Please enable location detection');
          }
          return true;

        
        case 7:
          setSubmitStage("Checking your details...");
          // Application gate before the PAN gate — see case 2.
          await assertCanApply();
          await assertKycVerified();

          // PAN gate first — a PAN owned by another account rejects the application, and
          // nothing may report submitted: true before that check has passed.
          if (data.panNumber) {
            try {
              await apiClient.verifyPan(data.panNumber);
            } catch (e: any) {
              if (e.message?.toLowerCase().includes('already registered') || e.message?.toLowerCase().includes('another account')) throw new Error('This PAN number is already registered with another account.');
            }
          }

          // Update User Info for Apply Now Flow
          const name7 = `${data.firstName} ${data.middleName ? data.middleName + ' ' : ''}${data.lastName}`.trim();
          const email7 = data.email || undefined;

          await apiClient.registerUser({
            name: name7,
            dob: data.dateOfBirth,
            gender: data.gender,
            email: email7,
            password: "Password@123",
            professionalEmail: data.professionalEmail || undefined,
          });

          // CRM Integration: Push lead after successful user creation for apply-now flow
          submitLeadToKylas(data, formData.phoneVerification?.phoneNumber || "", formData.basicDetails, formData.kylasLeadId);

          // Verify & save the Aadhaar BEFORE the application is created. Throws on any
          // failure, so no application is filed without the Aadhaar landing in the DB.
          const verifiedAadhaar7 = await verifyAndSaveAadhaar(data.aadhaarNumber);

          await uploadApplicationDocuments({
            aadhaar: data.aadhaarImage,
            pan: data.panImage,
            salarySlip: data.salarySlipImage,
            bankStatement: data.bankStatementImage,
          }, setSubmitStage);

          // Create the application — the profile and every document are in place
          await createApplication(
            withCurrentAddress(formData.basicDetails, data),
            verifiedAadhaar7,
          );

          return true;

        default:
          return false;
      }
    } catch (err: any) {
      const errorMsg = err.message || '';
      const lowerError = errorMsg.toLowerCase();

      let finalErrorMsg = '';
      if (isApplicationBlockedError(err)) {
        // Clear token so on refresh they aren't considered logged in or pushed to step 2
        apiClient.clearToken();
        finalErrorMsg = errorMsg;
        toast.error(finalErrorMsg);
        setTimeout(() => {
          router.push('/login');
        }, 1500);
      } else if (err instanceof KycNotVerifiedError || err instanceof DocumentUploadError) {
        // Before the PAN branch, which would call these a PAN conflict.
        finalErrorMsg = errorMsg;
        toast.error(finalErrorMsg);
      } else if (lowerError.includes('aadhaar')) {
        // Checked before the PAN branch: an Aadhaar failure whose backend message happens
        // to contain "pan" must not be reported to the user as a PAN conflict.
        finalErrorMsg = errorMsg;
        toast.error(finalErrorMsg);
      } else if (/\bpan\b/.test(lowerError) || lowerError.includes('another account')) {
        // PAN conflict — show message but don't redirect
        finalErrorMsg = 'This PAN number is already registered with another account.';
        toast.error(finalErrorMsg);
      } else if (lowerError.includes('email already registered')) {
        finalErrorMsg = 'This email is already in use. Please use a different email.';
        toast.error(finalErrorMsg);
      } else {
        finalErrorMsg = errorMsg || 'An error occurred. Please try again.';
        toast.error(finalErrorMsg);
      }
      setError(finalErrorMsg);
      return false;
    } finally {
      setIsLoading(false);
      setSubmitStage(null);
    }
  }, [formData]);

  const resetForm = useCallback(() => {
    setFormData(initialFormData);
    setCurrentStep(1);
    setError(null);
    setIsLoading(false);
  }, []);

  return {
    currentStep,
    formData,
    isLoading,
    submitStage,
    error,
    blockedApplication,
    setBlockedApplication,
    applicationId,
    applicationCreatedAt,
    setCurrentStep,
    updateFormData,
    submitStep,
    resetForm,
  };
}
