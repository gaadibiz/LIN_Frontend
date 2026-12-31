/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import React, { Suspense } from "react";
import { useRouter } from "next/navigation";
import { useAffiliate } from "@/hooks/useAffiliate";
import { formatAppNumber, maskAadhaar, isOfficialEmail } from "@/lib/utils";
import { getSubmittedApplications } from "@/lib/application-status";
import {
  getApplicationBlock,
  formatApplicationStatus,
  isRepayableApplication,
  isSyncableApplication,
  getReapplyEligibilityBlock,
  getReloanEligibilityBlock,
  IN_PROCESS_LABEL,
  type ApplicationBlock,
} from "@/lib/application-gate";
import { SubmittingOverlay } from "@/components/signup/SubmittingOverlay";
import { ApplicationBlockedNotice } from "@/components/signup/ApplicationBlockedNotice";
import { EligibilityNotice } from "@/components/dashboard/EligibilityNotice";
import { InternalIssueNotice } from "@/components/dashboard/InternalIssueNotice";

import {
  LayoutDashboard,
  Search,
  PlusCircle,
  Wallet,
  History,
  Headphones,
  LogOut,
  Lock,
  PencilLine,
  Check,
  ArrowRight,
  Calendar,
  CreditCard,
  ArrowUpRight,
  Mail,
  MessageCircle,
  Loader2,
  ChevronDown,
  FileX2,
  Bookmark,
  RefreshCw,
  ShieldCheck,
  Copy,
  Download,
} from "lucide-react";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { useSignup } from "@/hooks/useSignup";
import { useScrollToTop } from "@/hooks/useScrollToTop";
import { Step0EligibilityCheck } from "@/components/signup/Step0EligibilityCheck";
import { Step4DocumentVerification } from "@/components/signup/Step4DocumentVerification";
import {
  EligibilityForm,
  DocumentVerificationForm,
} from "@/lib/signup-schemas";
import { FileUpload } from "@/components/ui/file-upload";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "sonner";
import { DigilockerModal } from "@/components/signup/DigilockerModal";
import { VerificationNote } from "@/components/VerificationNote";
import {
  checkAadhaarOnProfile,
  describeFailure,
  describeMissingPan,
  fetchDigilockerSession,
  isValidPanName,
  normalisePanName,
  openConsentPopup,
  readAadhaarProfile,
  readAadhaarStatus,
  readPan,
  readPanStatus,
  steerPopupTo,
  traceStart,
  type DigilockerSession,
  type DigilockerStatus,
  type AadhaarProfile,
  PAN_ALREADY_REGISTERED,
  PAN_NAME_ERROR,
} from "@/lib/digilocker";

export const dynamic = "force-dynamic";

const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;

// Collection account customers repay into, shown on the Repay loan tab.
const REPAYMENT_DETAILS = [
  { label: "Account holder", value: "NAVEEN FINANCE PVT LTD", copyable: false },
  {
    label: "Bank and branch",
    value: "IDFC BANK, Dunlop, Kolkata",
    copyable: false,
  },
  { label: "Current account no.", value: "10292458665", copyable: true },
  { label: "IFSC code", value: "IDFB0060145", copyable: true },
  { label: "UPI ID", value: "naveen8665@idfcbank", copyable: true },
];

// Static IDFC FIRST merchant QR for the same account (decodes to
// upi://pay?pa=naveen8665@idfcbank ... mid=MID10292458665). Rendered from
// public/qr/MerchantQRCode_Naveen8665@idfcbank_1st Acconut_17.08.26.pdf.
const REPAYMENT_QR_SRC = "/qr/naveen-finance-upi-qr.png";

// Finnaux loan figures. The backend leaves them empty until the loan exists in Finnaux.
const formatFinnauxAmount = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? `₹${amount.toLocaleString("en-IN")}` : null;
};

// Date-only values parse as UTC, so they are formatted in UTC to keep the same day.
const formatFinnauxDate = (value: unknown): string => {
  const date = value ? new Date(String(value)) : null;
  if (!date || Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

const statusBadgeClass = (status: unknown): string => {
  const label = formatApplicationStatus(status as string);
  if (label === IN_PROCESS_LABEL) return "bg-amber-100 text-amber-700";
  switch (label.toUpperCase().replace(/[\s-]+/g, "_")) {
    case "REJECTED":
    case "DECLINED":
    case "OVERDUE":
      return "bg-red-100 text-red-700";
    case "PARTIALLY_PAID":
      return "bg-blue-100 text-blue-700";
    case "APPROVED":
    case "DISBURSED":
    case "LIVE":
    case "COMPLETED":
      return "bg-emerald-100 text-emerald-700";
    default:
      return "bg-gray-100 text-gray-700";
  }
};

const copyRepaymentDetail = async (detail: {
  label: string;
  value: string;
}) => {
  try {
    await navigator.clipboard.writeText(detail.value);
    toast.success(`${detail.label} copied`);
  } catch {
    toast.error("Could not copy. Please copy it manually.");
  }
};

interface ReloanFlowProps {
  /** True once both the Aadhaar and the PAN are verified. */
  isKycVerified: boolean;
  aadhaarNumber: string;
  panNumber: string;
  /** The Aadhaar and PAN fields with their DigiLocker button, shown until both are verified. */
  kycFields: React.ReactNode;
}

function ReloanFlow({
  isKycVerified,
  aadhaarNumber,
  panNumber,
  kycFields,
}: ReloanFlowProps) {
  const {
    currentStep,
    formData,
    isLoading,
    submitStage,
    error,
    applicationId,
    setCurrentStep,
    updateFormData,
    submitStep,
  } = useSignup();

  const [internalStep, setInternalStep] = React.useState(1);
  const [applicationSubmitted, setApplicationSubmitted] = React.useState(false);
  const [eligibilityStatus, setEligibilityStatus] = React.useState<
    "pending" | "eligible" | "rejected"
  >("pending");
  const [isCheckingEligibility, setIsCheckingEligibility] =
    React.useState(false);
  const [isSubmittingDoc, setIsSubmittingDoc] = React.useState(false);
  // Set from the profile: non-null while an application is in process, or a rejection
  // is still inside the waiting period.
  const [applicationBlock, setApplicationBlock] =
    React.useState<ApplicationBlock | null>(null);
  const [blockedAadhaar, setBlockedAadhaar] = React.useState<string>("");
  const [internalIssue, setInternalIssue] = React.useState<boolean>(false);
  // Until the profile answers we don't know whether to show the form or a notice.
  const [isLoadingProfile, setIsLoadingProfile] = React.useState(true);

  // Scroll to top when the step changes or when the success/rejection screen appears
  useScrollToTop([
    internalStep,
    applicationSubmitted,
    eligibilityStatus,
    applicationBlock,
  ]);

  // Pre-fill data if authenticated
  React.useEffect(() => {
    const fetchProfile = async () => {
      try {
        const { apiClient } = await import("@/lib/api");
        const res = await apiClient.getCompleteProfile();
        if (res && res.profile) {
          const p = res.profile as any;

          setInternalIssue(Boolean(p.internalIssue));

          // In process, or rejected inside the waiting period -> the reloan form is
          // replaced by a notice explaining which
          setApplicationBlock(getApplicationBlock(p.loanApplications));
          setBlockedAadhaar(p.aadhaarVerification?.aadhaarNumber || "");

          if (p.panVerification || p.aadhaarVerification || p.name) {
            updateFormData("personalDetails", {
              panNumber: p.panVerification?.panNumber || "",
              firstName: p.name || "",
              aadhaarNumber: p.aadhaarVerification?.aadhaarNumber || "",
              email: p.email || "",
              dateOfBirth: p.dob
                ? new Date(p.dob).toISOString().split("T")[0]
                : "",
              gender: p.gender === "MALE" ? "Male" : "Female",
              consentOne: true,
              consentTwo: true,
            });
          }
          updateFormData("basicDetails", {
            loanAmount: 0,
            purposeOfLoan: "",
            occupation:
              p.employment?.employmentType === "SALARIED"
                ? "Salaried"
                : p.employment?.employmentType === "SELF_EMPLOYED"
                  ? "Self Employed"
                  : "Salaried",
            monthlySalaryRange: p.employment?.monthlyIncome?.toString() || "",
            salaryReceivedIn: "Bank Transfer",
            city: p.address?.city || "",
            companyName: p.employment?.employerName || "-",
            professionName: "",
            companyAddress: p.employment?.companyAddress || "",
            monthlyIncome: p.employment?.monthlyIncome || 30000,
            jobStability: p.employment?.stability || "Stable",
            currentAddress: p.address?.currentAddress || "",
            currentAddressType:
              p.address?.currentAddressType || "Owner(Self or Family)",
            permanentAddress: p.address?.permanentAddress || "",
            pinCode: p.address?.postalCode || "",
          });
        }
      } catch (e) {
        console.error("Failed to load profile for reloan", e);
      } finally {
        setIsLoadingProfile(false);
      }
    };
    fetchProfile();
  }, [updateFormData]);

  // The application is filed with the numbers on the form, so they follow the verified ones.
  const personalDetails = formData.personalDetails;
  React.useEffect(() => {
    if (!isKycVerified || !aadhaarNumber) return;
    if (
      personalDetails?.aadhaarNumber === aadhaarNumber &&
      personalDetails?.panNumber === panNumber
    ) {
      return;
    }
    updateFormData("personalDetails", {
      ...personalDetails,
      aadhaarNumber,
      panNumber,
    });
  }, [isKycVerified, aadhaarNumber, panNumber, personalDetails, updateFormData]);

  const handleEligibilitySubmit = async (data: EligibilityForm) => {
    setIsCheckingEligibility(true);
    updateFormData("basicDetails", {
      ...formData.basicDetails,
      loanAmount: data.loanAmount,
      purposeOfLoan: data.purposeOfLoan,
      occupation: data.occupation,
      monthlySalaryRange: data.monthlySalaryRange,
      salaryReceivedIn: data.salaryReceivedIn,
      city: data.city,
    });

    try {
      const token =
        typeof window !== "undefined"
          ? localStorage.getItem("authToken")
          : null;
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000"}/api/loans/check-eligibility`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            loanAmount: data.loanAmount,
            purposeOfLoan: data.purposeOfLoan,
            occupation: data.occupation,
            salaryReceivedIn: data.salaryReceivedIn,
            monthlySalaryRange: data.monthlySalaryRange,
            city: data.city,
          }),
        },
      );
      const result = await response.json();
      if (result.eligible) {
        setEligibilityStatus("eligible");
        const combinedData = {
          ...formData.basicDetails,
          loanAmount: data.loanAmount,
          purposeOfLoan: data.purposeOfLoan,
          occupation: data.occupation,
          monthlySalaryRange: data.monthlySalaryRange,
          salaryReceivedIn: data.salaryReceivedIn,
          city: data.city,
        };
        const success = await submitStep(3, combinedData);
        if (success) {
          setInternalStep(2);
        } else {
          alert("Something went wrong. Please try again.");
        }
      } else {
        setEligibilityStatus("rejected");
      }
    } catch (e) {
      console.error("Eligibility check failed", e);
      // Local fallback logic
      if (
        data.occupation !== "Salaried" ||
        data.salaryReceivedIn !== "Bank Transfer"
      ) {
        setEligibilityStatus("rejected");
      } else {
        setEligibilityStatus("eligible");
        const combinedData = {
          ...formData.basicDetails,
          loanAmount: data.loanAmount,
          purposeOfLoan: data.purposeOfLoan,
          occupation: data.occupation,
          monthlySalaryRange: data.monthlySalaryRange,
          salaryReceivedIn: data.salaryReceivedIn,
          city: data.city,
        };
        const success = await submitStep(3, combinedData);
        if (success) {
          setInternalStep(2);
        } else {
          alert("Something went wrong. Please try again.");
        }
      }
    } finally {
      setIsCheckingEligibility(false);
    }
  };

  const handleDocumentVerificationSubmit = async (
    data: DocumentVerificationForm,
  ): Promise<void> => {
    if (!isKycVerified) {
      toast.error("Please verify your Aadhaar and PAN first.");
      return;
    }
    setIsSubmittingDoc(true);
    try {
      updateFormData("documentVerification", data);

      const success = await submitStep(4, data);
      if (success) {
        setApplicationSubmitted(true);
      }
    } finally {
      setIsSubmittingDoc(false);
    }
  };

  if (applicationSubmitted) {
    return (
      <div className="flex flex-col items-center py-10 text-center fade-in bg-white rounded-3xl border border-gray-100 p-8 shadow-sm">
        <div className="w-20 h-20 rounded-full bg-[#e8f5e9] flex items-center justify-center mb-6 relative">
          <Check className="w-10 h-10 text-[#4ade80]" strokeWidth={4} />
        </div>
        <h3 className="text-2xl font-bold text-[#14532d] mb-3">
          Reapply Successful!
        </h3>
        <p className="font-medium text-gray-600 mb-6">
          Your new loan application has been submitted.
        </p>
        {applicationId && (
          <div className="bg-[#f0fdf4] rounded-2xl py-3 px-6 mb-8 border border-green-100 flex items-center gap-3">
            <Bookmark className="text-[#16a34a] w-5 h-5" />
            <span className="text-[#14532d] font-bold">
              Application ID:{" "}
              {formatAppNumber(
                applicationId,
                formData.personalDetails?.aadhaarNumber,
              )}
            </span>
          </div>
        )}
        <button
          onClick={() => window.location.reload()}
          className="bg-[#16a34a] text-white px-8 py-3 rounded-xl font-bold shadow-md hover:bg-green-700 transition-all"
        >
          View in Dashboard
        </button>
      </div>
    );
  }

  if (isLoadingProfile) {
    return (
      <div
        role="status"
        aria-label="Loading"
        className="bg-white rounded-3xl border border-gray-100 p-8 min-h-[400px] flex items-center justify-center shadow-[0_8px_30px_rgb(0,0,0,0.04)]"
      >
        <Loader2 className="w-10 h-10 text-red-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-3xl border border-gray-100 p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
      <SubmittingOverlay stage={submitStage} />
      <div className="mb-8">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-bold text-red-600">
            {internalStep === 1 ? "Check Eligibility" : "Upload Documents"}
          </h3>
          <span className="text-sm text-gray-600">{internalStep}/2</span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-2">
          <div
            className="bg-red-600 h-2 rounded-full transition-all duration-300"
            style={{ width: `${(internalStep / 2) * 100}%` }}
          ></div>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-md p-4 mb-6">
          <p className="text-red-600 text-sm">{error}</p>
        </div>
      )}

      <div className="space-y-6">
        {internalIssue ? (
          <InternalIssueNotice />
        ) : applicationBlock ? (
          <ApplicationBlockedNotice
            block={applicationBlock}
            aadhaarNumber={blockedAadhaar}
          />
        ) : eligibilityStatus === "rejected" ? (
          <div className="w-full py-8 flex flex-col items-center">
            <div className="w-24 h-24 bg-[#f5f3ff] rounded-full flex items-center justify-center mb-6 border-4 border-white shadow-sm">
              <FileX2 className="w-12 h-12 text-[#c2bdf1]" />
            </div>
            <h3 className="text-xl font-extrabold text-[#312c5b] mb-3 text-center">
              Application Not Approved
            </h3>
            <p className="text-[#6b7280] mb-6 text-center text-sm font-medium max-w-sm">
              As per our credit policy, we are currently unable to process your
              loan application.
            </p>
            <button
              onClick={() => {
                setEligibilityStatus("pending");
                setInternalStep(1);
              }}
              className="text-[#5b4dff] font-bold hover:underline"
            >
              Try Again
            </button>
          </div>
        ) : (
          <>
            {internalStep === 1 && (
              <Step0EligibilityCheck
                onSubmit={handleEligibilitySubmit}
                isLoading={isCheckingEligibility}
                formData={formData.basicDetails as any}
                isProfileComplete={true}
                stepLabel="Step 1 of 2"
              />
            )}
            {internalStep === 2 && (
              <Step4DocumentVerification
                onSubmit={handleDocumentVerificationSubmit}
                formData={formData.documentVerification}
                setFormData={(data) =>
                  updateFormData("documentVerification", data)
                }
                isPayslipOptional={true}
                isLoading={isSubmittingDoc || isLoading}
                submitText="Submit Application"
                kycFields={isKycVerified ? null : kycFields}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

// The two ways back into the loan form. They sit side by side in the sidebar and are
// always both visible — what differs is who is allowed to use them, and the alert shown
// to whoever is not (see reapplyBlock / reloanBlock below).
const REAPPLY_TAB = "Reapply";
const RELOAN_TAB = "Reloan";

function DashboardContent() {
  const router = useRouter();
  const { getLinkWithRef } = useAffiliate();
  const [activeTab, setActiveTab] = React.useState("Dashboard");

  // Scroll to top when switching dashboard tabs
  useScrollToTop([activeTab]);
  const [isLoading, setIsLoading] = React.useState(true); // Loading state
  // Nothing of the dashboard is rendered until access is confirmed. The check fails
  // closed: no token, no profile, a failed request or no submitted application all
  // send the user away instead of showing the dashboard.
  const [accessState, setAccessState] = React.useState<"checking" | "granted">(
    "checking",
  );
  const [loanHistoryData, setLoanHistoryData] = React.useState<any[]>([]);
  const [searchQuery, setSearchQuery] = React.useState({
    appId: "",
    phone: "",
  });
  // The reference number last searched for. Null until Track now is pressed.
  const [trackedNumber, setTrackedNumber] = React.useState<string | null>(null);
  const [reloanData, setReloanData] = React.useState({
    amount: "",
    appNumber: "",
  });

  const [editingFields, setEditingFields] = React.useState<
    Record<string, boolean>
  >({});

  const [missingDocs, setMissingDocs] = React.useState<string[]>([]);
  const [hasApplication, setHasApplication] = React.useState(false);
  // Reloan is earned by a finished loan; Reapply by waiting out the cooldown, if any. Both rules
  // are computed from the applications themselves, so the raw list is kept here. It stays
  // null until the profile arrives, which is what tells the two tabs "not known yet".
  const [loanApplications, setLoanApplications] = React.useState<
    unknown[] | null
  >(null);
  // Reference numbers in the eligibility notice are built from this, exactly as Loan
  // History builds its own — the same application must read the same in both places.
  const [profileAadhaar, setProfileAadhaar] = React.useState<string>("");
  const [isProfileComplete, setIsProfileComplete] = React.useState(false);
  const [uploadFiles, setUploadFiles] = React.useState<
    Record<string, File | null>
  >({});
  const [isUploadingDocs, setIsUploadingDocs] = React.useState(false);
  const [internalIssue, setInternalIssue] = React.useState<boolean>(false);

  // Repay Loan only ever lists disbursed and completed loans. Loan history keeps
  // showing every submitted application, whatever its status.
  const repayableLoans = React.useMemo(
    () => loanHistoryData.filter(isRepayableApplication),
    [loanHistoryData],
  );

  // Tabs are selected by `id`, never by the label, so a label may change with the profile
  // without a selected tab ever losing its match.
  const sidebarItems = [
    { id: "Dashboard", name: "Dashboard", icon: <LayoutDashboard size={20} /> },
    { id: "Track loan", name: "Track loan", icon: <Search size={20} /> },
    { id: REAPPLY_TAB, name: "Reapply", icon: <RefreshCw size={20} /> },
    // { id: RELOAN_TAB, name: "Reloan", icon: <PlusCircle size={20} /> },
    { id: "Repay loan", name: "Repay loan", icon: <Wallet size={20} /> },
    { id: "Loan history", name: "Loan history", icon: <History size={20} /> },
    { id: "Support", name: "Support", icon: <Headphones size={20} /> },
  ];

  // Why this customer may not reapply / reloan, or null when they may. Both are computed
  // from the applications on the profile, and stay null while it is still being fetched —
  // the pane shows a loading line then, rather than a form or a refusal it cannot justify.
  const reapplyBlock = React.useMemo(
    () =>
      loanApplications ? getReapplyEligibilityBlock(loanApplications) : null,
    [loanApplications],
  );
  const reloanBlock = React.useMemo(
    () =>
      loanApplications ? getReloanEligibilityBlock(loanApplications) : null,
    [loanApplications],
  );

  // Reapply and Reloan are always clickable and always open. An ineligible customer is not
  // stopped at the click with an alert — the tab opens and the pane explains why, with the
  // applications, their status and the dates behind the decision (see EligibilityNotice).
  const openTab = (tabId: string) => {
    setActiveTab(tabId);
  };

  // Initial empty states
  const [personalDetails, setPersonalDetails] = React.useState([
    { label: "First name as per PAN", value: "Loading...", locked: true },
    { label: "Last name", value: "Loading...", locked: true },
    { label: "Date of birth as per PAN", value: "Loading...", locked: true },
    { label: "Mobile number", value: "Loading...", locked: true },
    { label: "Gender", value: "Loading...", locked: true },
    { label: "Email ID", value: "Loading...", locked: true },
  ]);

  const [employmentData, setEmploymentData] = React.useState([
    { id: "emp_1", label: "Company name", value: "Not added" },
    { id: "emp_2", label: "Company address", value: "Not added" },
    { id: "emp_3", label: "Monthly income", value: "Not added" },
    { id: "emp_4", label: "Stability in current job", value: "Not added" },
  ]);

  const [addressData, setAddressData] = React.useState([
    {
      id: "addr_1",
      label: "Current address with landmark",
      value: "Not added",
    },
    { id: "addr_2", label: "Current address type", value: "Not added" },
    { id: "addr_3", label: "Permanent address", value: "Not added" },
  ]);

  // Email Verification State for Dashboard Personal Details section
  const verifiedEmailsRef = React.useRef<Set<string>>(new Set());
  const [userProfessionalEmail, setUserProfessionalEmail] = React.useState("");
  const [emailStatus, setEmailStatus] = React.useState<
    "idle" | "sending" | "sent" | "verifying" | "verified"
  >("idle");
  const [emailOtp, setEmailOtp] = React.useState("");
  const [emailResendIn, setEmailResendIn] = React.useState(0);
  const [showEmailOtp, setShowEmailOtp] = React.useState(false);

  // Aadhaar DigiLocker Verification State for Dashboard Personal Details section
  const [userAadhaar, setUserAadhaar] = React.useState("");
  const [aadhaarDigilockerStatus, setAadhaarDigilockerStatus] = React.useState<
    "unverified" | "CONSENT_COMPLETED"
  >("unverified");
  const [digilockerSession, setDigilockerSession] =
    React.useState<DigilockerSession | null>(null);
  const [digilockerPopup, setDigilockerPopup] = React.useState<Window | null>(
    null,
  );
  const [isRequestingDigilocker, setIsRequestingDigilocker] =
    React.useState(false);
  const digilockerPopupRef = React.useRef<Window | null>(null);
  const digilockerAadhaarRef = React.useRef<string>("");

  // PAN, verified in the same DigiLocker consent. An unverified one can be typed straight
  // away, because it is sent along with the Aadhaar when DigiLocker is opened.
  const [userPan, setUserPan] = React.useState("");
  // Name as printed on the PAN card. Only sent with the DigiLocker request.
  const [userPanName, setUserPanName] = React.useState("");
  const [isPanVerified, setIsPanVerified] = React.useState(false);
  const [panIssue, setPanIssue] = React.useState<string | null>(null);
  // Why each saved document is not verified, from the profile. panIssue is the last attempt's.
  const [savedPanIssue, setSavedPanIssue] = React.useState<string | null>(null);
  const [aadhaarIssue, setAadhaarIssue] = React.useState<string | null>(null);
  const isAadhaarVerified = aadhaarDigilockerStatus === "CONSENT_COMPLETED";
  const canEnterPan = !isPanVerified && !isRequestingDigilocker;
  // Not needed once the PAN is verified, as neither is sent again.
  const hasValidPanName = isPanVerified || isValidPanName(userPanName);
  const canOpenDigilocker =
    userAadhaar.replace(/\D/g, "").length === 12 &&
    PAN_PATTERN.test(userPan) &&
    hasValidPanName;
  const unverifiedDetails = [
    !isAadhaarVerified && "Aadhaar",
    !isPanVerified && "PAN",
  ]
    .filter(Boolean)
    .join(" and ");

  const acceptPan = React.useCallback((pan: string) => {
    setUserPan(pan.trim().toUpperCase());
    setIsPanVerified(true);
    setPanIssue(null);
  }, []);

  // With both verified only the bank statement is still required, as on page load.
  React.useEffect(() => {
    if (!isAadhaarVerified || !isPanVerified) return;
    setIsProfileComplete(true);
    setMissingDocs((docs) => docs.filter((type) => type === "BANK_STATEMENT"));
  }, [isAadhaarVerified, isPanVerified]);

  // The backend can save a verification after the DigiLocker panel is gone, so the profile
  // is read again until both documents are verified. Zero means not watching; each bump
  // starts a fresh two minutes. The panel does its own polling while it is open.
  const [kycWatch, setKycWatch] = React.useState(0);
  const watchKyc = React.useCallback(() => setKycWatch((n) => n + 1), []);
  const completeRef = React.useRef<(profile: AadhaarProfile) => Promise<void>>(
    async () => {},
  );
  React.useEffect(() => {
    if (!kycWatch || (isAadhaarVerified && isPanVerified)) return;
    let stopped = false;
    let isChecking = false;
    const check = async () => {
      if (isChecking) return;
      isChecking = true;
      try {
        const { apiClient } = await import("@/lib/api");
        const res = await apiClient.getCompleteProfile();
        if (stopped) return;

        const aadhaarStatus = readAadhaarStatus(res);
        const panStatus = readPanStatus(res);
        setAadhaarIssue(aadhaarStatus.issue);
        setSavedPanIssue(panStatus.issue);

        if (!isAadhaarVerified) {
          const expectedAadhaar = digilockerAadhaarRef.current;
          const found = readAadhaarProfile(res, { expectedAadhaar });
          if (found) {
            await completeRef.current(found);
            return;
          }
        }

        const pan = readPan(res);
        if (!isPanVerified && panStatus.verified && pan.panNumber) {
          acceptPan(pan.panNumber);
          toast.success("PAN verified successfully through DigiLocker.");
        }
      } catch {
        // One failed read is not an answer; the next one tries again.
      } finally {
        isChecking = false;
      }
    };
    const timer = window.setInterval(check, 5000);
    const giveUp = window.setTimeout(() => window.clearInterval(timer), 120_000);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(giveUp);
      window.removeEventListener("focus", check);
    };
  }, [kycWatch, isAadhaarVerified, isPanVerified, acceptPan]);

  const handleDigilockerSubmit = async () => {
    const digits = String(userAadhaar || "").replace(/\D/g, "");
    const pan = userPan.trim().toUpperCase();

    traceStart("step 1/7 — DigiLocker button pressed", {
      aadhaarNumber: digits,
      panNumber: pan,
    });

    if (digits.length !== 12) {
      toast.error("Please enter a valid 12-digit Aadhaar number.");
      return;
    }
    if (!PAN_PATTERN.test(pan)) {
      toast.error("Please enter a valid PAN number.");
      return;
    }
    if (!hasValidPanName) {
      toast.error(PAN_NAME_ERROR);
      return;
    }

    const popup = openConsentPopup();
    digilockerPopupRef.current = popup;
    setDigilockerPopup(popup);
    digilockerAadhaarRef.current = digits;
    setPanIssue(null);
    setKycWatch(0);

    setIsRequestingDigilocker(true);
    try {
      const { session, error } = await fetchDigilockerSession(digits, pan, {
        aadhaar: isAadhaarVerified,
        pan: isPanVerified,
      }, normalisePanName(userPanName));
      if (!session) {
        popup?.close();
        digilockerPopupRef.current = null;
        setDigilockerPopup(null);
        toast.error(
          error || "Could not open DigiLocker right now. Please try again.",
        );
        return;
      }

      steerPopupTo(popup, session.url);
      setDigilockerSession(session);

      if (!popup) {
        toast.error(
          "Please allow pop-ups for this site, then use the Open DigiLocker button.",
        );
      }
    } finally {
      setIsRequestingDigilocker(false);
    }
  };

  const handleDigilockerCancel = () => {
    digilockerPopupRef.current?.close();
    digilockerPopupRef.current = null;
    setDigilockerPopup(null);
    setDigilockerSession(null);
    // They may have finished in DigiLocker before closing the panel.
    watchKyc();
  };

  const handleDigilockerReopen = () => {
    if (!digilockerSession) return;

    const existing = digilockerPopupRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      return;
    }

    const popup = openConsentPopup();
    digilockerPopupRef.current = popup;
    setDigilockerPopup(popup);

    if (!popup) {
      toast.error(
        "Pop-ups are blocked. Allow them for this site and try again.",
      );
      return;
    }
    steerPopupTo(popup, digilockerSession.url);
  };

  const handleDigilockerComplete = async (
    status: DigilockerStatus,
    profile?: AadhaarProfile,
    reason?: string,
  ) => {
    digilockerPopupRef.current?.close();
    digilockerPopupRef.current = null;
    setDigilockerPopup(null);
    setDigilockerSession(null);

    // A reported failure is checked against the backend's record first: it may have
    // verified both documents even though this attempt lost track of it.
    if (status !== "success" && digilockerAadhaarRef.current) {
      const saved = await checkAadhaarOnProfile({
        expectedAadhaar: digilockerAadhaarRef.current,
      });
      if (
        saved &&
        ((saved.panNumber && saved.panVerified) ||
          saved.panReason === PAN_ALREADY_REGISTERED)
      ) {
        status = "success";
        profile = saved;
      }
    }

    if (status !== "success") {
      // A retry made only for the PAN must not take away a verified Aadhaar.
      const message =
        isAadhaarVerified && !reason
          ? describeMissingPan()
          : describeFailure(reason);
      if (isAadhaarVerified) setPanIssue(message);
      toast.error(message);
      watchKyc();
      return;
    }

    const digits =
      (profile?.aadhaarNumber || "").replace(/\D/g, "") ||
      digilockerAadhaarRef.current ||
      String(userAadhaar || "").replace(/\D/g, "");

    if (digits) {
      setUserAadhaar(digits);
      setProfileAadhaar(digits);
    }

    // An attempt made only for the PAN leaves the verified Aadhaar alone.
    if (!isAadhaarVerified) {
      try {
        const { apiClient } = await import("@/lib/api");
        if (digits) {
          await apiClient.validateAadhaar(digits);
        }
      } catch (err) {
        console.error("Aadhaar validation endpoint error:", err);
      }

      setAadhaarDigilockerStatus("CONSENT_COMPLETED");
      toast.success("Aadhaar verified successfully through DigiLocker.");
    }

    if (profile?.panNumber && profile.panVerified) {
      acceptPan(profile.panNumber);
      if (!isPanVerified) toast.success("PAN verified successfully through DigiLocker.");
    } else if (!isPanVerified) {
      const message = describeMissingPan(
        profile?.panReason,
        profile?.panMessage,
      );
      setPanIssue(message);
      toast.error(message);
      watchKyc();
    }
  };

  React.useEffect(() => {
    completeRef.current = (profile) =>
      handleDigilockerComplete("success", profile);
  });

  React.useEffect(() => {
    if (emailResendIn <= 0) return;
    const timer = setTimeout(() => setEmailResendIn(emailResendIn - 1), 1000);
    return () => clearTimeout(timer);
  }, [emailResendIn]);

  React.useEffect(() => {
    const normalized = userProfessionalEmail.trim().toLowerCase();
    if (normalized && verifiedEmailsRef.current.has(normalized)) {
      setEmailStatus("verified");
      setShowEmailOtp(false);
      setEmailOtp("");
      return;
    }
    setEmailStatus("idle");
    setEmailOtp("");
    setShowEmailOtp(false);
  }, [userProfessionalEmail]);

  const handleSendEmailOtp = async () => {
    const address = userProfessionalEmail.trim();
    if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    if (!isOfficialEmail(address)) {
      toast.error("Please enter a valid official email id.");
      return;
    }

    setEmailStatus("sending");
    setShowEmailOtp(true);
    try {
      const { apiClient } = await import("@/lib/api");
      await apiClient.requestEmailOtp(address);
      setEmailStatus("sent");
      setEmailOtp("");
      setEmailResendIn(30);
      toast.success("OTP sent to your email.");
    } catch (e: any) {
      const msg = (e.message || "").toLowerCase();
      if (msg.includes("already verified")) {
        verifiedEmailsRef.current.add(address.toLowerCase());
        setEmailStatus("verified");
        setShowEmailOtp(false);
        toast.success("Email is already verified.");
        return;
      }
      setEmailStatus("idle");
      setShowEmailOtp(false);
      toast.error(e.message || "Could not send the OTP. Please try again.");
    }
  };

  const handleVerifyEmailOtp = async (otp: string) => {
    const address = userProfessionalEmail.trim();
    const normalized = address.toLowerCase();
    setEmailStatus("verifying");
    try {
      const { apiClient } = await import("@/lib/api");
      await apiClient.verifyEmailOtp(address, otp);
      verifiedEmailsRef.current.add(normalized);
      setEmailStatus("verified");
      toast.success("Email verified successfully.");
      setTimeout(() => setShowEmailOtp(false), 2000);
    } catch (e: any) {
      const msg = (e.message || "").toLowerCase();
      if (msg.includes("already verified")) {
        verifiedEmailsRef.current.add(normalized);
        setEmailStatus("verified");
        setTimeout(() => setShowEmailOtp(false), 2000);
        return;
      }
      setEmailStatus("sent");
      setEmailOtp("");
      toast.error(e.message || "Invalid OTP. Please try again.");
    }
  };

  const handleEmailOtpChange = (val: string) => {
    const digits = val.replace(/\D/g, "");
    setEmailOtp(digits);
    if (digits.length === 6) {
      handleVerifyEmailOtp(digits);
    }
  };

  // State for real loan history already declared above

  // Puts a profile's loans on screen. Shared by the first load and the Refresh button.
  const showLoans = (p: any, submittedApplications: any[]) => {
    // Extract and merge actual loan applications/loans from the profile.
    // Drafts are excluded, so they show up neither here nor in Track Loan.
    const allData: any[] = submittedApplications.map((app: any) => ({
      id: `APP-${app.id}`,
      rawId: app.id,
      number: formatAppNumber(
        app.id,
        p.aadhaarVerification?.aadhaarNumber,
      ),
      amount: app.loanAmount
        ? `₹${app.loanAmount.toLocaleString("en-IN")}`
        : "Evaluating",
      rawAmount: app.loanAmount,
      finnauxLoanAmount: formatFinnauxAmount(app.finnauxLoanAmount),
      finnauxNetPayableAmount: formatFinnauxAmount(
        app.finnauxNetPayableAmount,
      ),
      finnauxLoanDate: formatFinnauxDate(app.finnauxLoanDate),
      finnauxDueDate: formatFinnauxDate(app.finnauxDueDate),
      date: new Date(app.createdAt).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
      lastUpdate: new Date(app.updatedAt || app.createdAt).toLocaleDateString(
        "en-GB",
        { day: "2-digit", month: "short", year: "numeric" },
      ),
      status: app.status || "PENDING",
      type: app.loanType?.replace(/_/g, " ") || "Personal Loan",
      source: "Application",
    }));

    setLoanHistoryData(
      allData.sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      ),
    );

    setLoanApplications(
      Array.isArray(p.loanApplications) ? p.loanApplications : [],
    );
  };

  const showLoansRef = React.useRef(showLoans);
  React.useEffect(() => {
    showLoansRef.current = showLoans;
  });

  // While Track loan is open its loans are read again on opening, every 10 seconds, and on
  // coming back to the browser tab. Only the loans are touched, as with Refresh.
  React.useEffect(() => {
    if (activeTab !== "Track loan" || accessState !== "granted") return;
    let stopped = false;
    let isReading = false;
    const refresh = async () => {
      if (isReading || document.visibilityState !== "visible") return;
      isReading = true;
      try {
        const { apiClient } = await import("@/lib/api");
        const response = await apiClient.getCompleteProfile();
        const profile = response?.profile as any;
        const submitted = getSubmittedApplications<any>(
          profile?.loanApplications,
        );
        if (!stopped && submitted.length > 0) {
          showLoansRef.current(profile, submitted);
        }
      } catch {
        // Keep what is on screen; the next read tries again.
      } finally {
        isReading = false;
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeTab, accessState]);

  const [refreshingLoanId, setRefreshingLoanId] = React.useState<
    number | null
  >(null);

  // Syncs one loan with Finnaux, then reads the profile again: the sync's own answer is not
  // relied on for the new figures. Only the loans are taken from the profile, so unsaved
  // edits on other tabs are kept.
  const handleRefreshLoan = async (applicationId: number) => {
    setRefreshingLoanId(applicationId);
    try {
      const { apiClient } = await import("@/lib/api");
      const synced = await apiClient.syncActiveLoan(applicationId);
      if (synced?.success === false) throw new Error(synced.message);

      const response = await apiClient.getCompleteProfile();
      const profile = response?.profile as any;
      const submitted = getSubmittedApplications<any>(
        profile?.loanApplications,
      );
      if (submitted.length === 0) {
        throw new Error(
          "Could not refresh your loan details. Please try again.",
        );
      }
      showLoans(profile, submitted);
      toast.success("Loan details updated.");
    } catch (e: any) {
      toast.error(
        e.message || "Could not refresh your loan details. Please try again.",
      );
    } finally {
      setRefreshingLoanId(null);
    }
  };

  // Fetch data on mount
  React.useEffect(() => {
    async function fetchData() {
      // Not logged in at all — never render the dashboard while waiting for a 401.
      if (!localStorage.getItem("authToken")) {
        router.push(getLinkWithRef("/login"));
        return;
      }

      try {
        // Import apiClient dynamically or assume it's imported at top (Added import below)
        const { apiClient } = await import("@/lib/api");
        const response = await apiClient.getCompleteProfile();

        if (!response || !response.profile) {
          router.push(getLinkWithRef("/"));
          return;
        }

        if (response.profile) {
          const p = response.profile as any;
          setInternalIssue(Boolean(p.internalIssue));

          // The dashboard is only for users who actually completed the form and
          // pressed the final submit. An application left behind by the
          // eligibility check is a draft (see lib/application-status.ts) — it
          // does not grant access, the user is sent back to finish applying.
          const submittedApplications = getSubmittedApplications<any>(
            p.loanApplications,
          );
          if (submittedApplications.length === 0) {
            router.push(getLinkWithRef("/"));
            return;
          }
          setAccessState("granted");

          // Split name into first and last (simple logic)
          const fullName = p.name || "";
          const nameParts = fullName.split(" ");
          const firstName = nameParts[0] || "-";
          const lastName = nameParts.slice(1).join(" ") || "-";
          const dob = p.dob ? new Date(p.dob).toLocaleDateString("en-GB") : "-";

          setPersonalDetails([
            { label: "First name as per PAN", value: firstName, locked: true },
            { label: "Last name", value: lastName, locked: true },
            { label: "Date of birth as per PAN", value: dob, locked: true },
            { label: "Mobile number", value: p.phone || "-", locked: true },
            { label: "Gender", value: p.gender || "-", locked: true },
            {
              label: "Email ID",
              value: p.email || "-",
              locked: true,
            },
          ]);

          const profileAadhaarNum = p.aadhaarVerification?.aadhaarNumber || "";
          setUserAadhaar(profileAadhaarNum);
          const aadhaarStatus = readAadhaarStatus(response);
          const panStatus = readPanStatus(response);
          setAadhaarIssue(aadhaarStatus.issue);
          setSavedPanIssue(panStatus.issue);

          const pan = readPan(response);
          setUserPan((pan.panNumber || "").toUpperCase());
          setIsPanVerified(panStatus.verified);
          if (pan.panReason === PAN_ALREADY_REGISTERED) {
            setPanIssue(describeMissingPan(pan.panReason, pan.panMessage));
          }

          if (aadhaarStatus.verified) {
            setAadhaarDigilockerStatus("CONSENT_COMPLETED");
          } else {
            setAadhaarDigilockerStatus("unverified");
          }
          // DigiLocker can bring the customer back by loading this page, before the
          // backend has finished saving.
          if (
            (!aadhaarStatus.verified || !panStatus.verified) &&
            (profileAadhaarNum || pan.panNumber)
          ) {
            watchKyc();
          }

          const profEmailAddr = p.professionalEmail
            ? String(p.professionalEmail).trim()
            : "";
          setUserProfessionalEmail(profEmailAddr);
          if (profEmailAddr && p.professionalEmailVerified) {
            verifiedEmailsRef.current.add(profEmailAddr.toLowerCase());
            setEmailStatus("verified");
          } else {
            setEmailStatus("idle");
          }

          if (p.employment) {
            const incomeVal = p.employment.monthlyIncome;
            let incomeDisplay = "-";
            if (incomeVal) {
              incomeDisplay = `₹${incomeVal.toLocaleString("en-IN")}`;
            }

            setEmploymentData([
              {
                id: "emp_1",
                label: "Employment Type",
                value: p.employment.employmentType
                  ? p.employment.employmentType.replace(/_/g, " ")
                  : "-",
              },
              {
                id: "emp_2",
                label: "Company name",
                value:
                  p.employment.employerName === "Self"
                    ? "-"
                    : p.employment.employerName || "-",
              },
              { id: "emp_3", label: "Monthly income", value: incomeDisplay },
              {
                id: "emp_4",
                label: "Stability in current job",
                value: p.employment.stability || "-",
              },
            ]);
          }

          if (p.address) {
            setAddressData([
              {
                id: "addr_1",
                label: "Current address with landmark",
                value: p.address.currentAddress || "-",
              },
              {
                id: "addr_2",
                label: "Current address type",
                value: p.address.currentAddressType || "-",
              },
              {
                id: "addr_3",
                label: "Permanent address",
                value: p.address.permanentAddress || "-",
              },
            ]);
          }

          showLoans(p, submittedApplications);

          const activeApp = submittedApplications.length > 0;
          const profileComplete = aadhaarStatus.verified && panStatus.verified;
          const requiredTypes = profileComplete
            ? ["BANK_STATEMENT"]
            : ["PAN", "AADHAAR", "PAY_SLIP", "BANK_STATEMENT"];
          const byType = p.documentSummary?.byType || {};
          const missing = requiredTypes.filter((type) => !(byType[type] > 0));

          setHasApplication(activeApp);
          setProfileAadhaar(p.aadhaarVerification?.aadhaarNumber || "");
          setIsProfileComplete(profileComplete);
          setMissingDocs(missing);
        }
      } catch (error) {
        // Expired session, network error, anything: don't fall through to a
        // rendered dashboard. Send the user back to the application flow.
        console.error("Failed to fetch dashboard data:", error);
        router.push(getLinkWithRef("/apply-now"));
      } finally {
        setIsLoading(false);
      }
    }
    fetchData();
  }, []);

  // Refs for all editable inputs to focus them
  const inputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});

  const toggleEdit = (fieldId: string) => {
    const isNowEditing = !editingFields[fieldId];
    setEditingFields((prev) => ({
      ...prev,
      [fieldId]: isNowEditing,
    }));

    if (isNowEditing) {
      // Focus the input immediately after state update
      setTimeout(() => {
        inputRefs.current[fieldId]?.focus();
      }, 0);
    }
  };

  const handleBlur = (fieldId: string) => {
    // Delay ensures that if we clicked the "Check" button, that click finishes first
    setTimeout(() => {
      setEditingFields((prev) => ({
        ...prev,
        [fieldId]: false,
      }));
    }, 150);
  };

  const handleInputChange = (
    id: string,
    newValue: string,
    type: "employment" | "address",
  ) => {
    if (type === "employment") {
      setEmploymentData((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, value: newValue } : item,
        ),
      );
    } else {
      setAddressData((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, value: newValue } : item,
        ),
      );
    }
  };

  const handleUpdateEmployment = async () => {
    setIsLoading(true);
    try {
      const { apiClient } = await import("@/lib/api");

      // Only update the fields that are actually editable (Company name, Stability)
      const data: any = {
        companyName: employmentData.find((i) => i.id === "emp_2")?.value || "",
        stability: employmentData.find((i) => i.id === "emp_4")?.value || "",
      };

      await apiClient.updateEmployment(data);
      alert("Employment details updated successfully!");
    } catch (error) {
      console.error("Failed to update employment:", error);
      alert("Failed to update details. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateAddress = async () => {
    setIsLoading(true);
    try {
      const { apiClient } = await import("@/lib/api");

      // Map array back to object
      const data = {
        currentAddress: addressData.find((i) => i.id === "addr_1")?.value || "",
        currentAddressType:
          addressData.find((i) => i.id === "addr_2")?.value || "",
        permanentAddress:
          addressData.find((i) => i.id === "addr_3")?.value || "",
      };

      await apiClient.updateAddress(data);
      alert("Address details updated successfully!");
    } catch (error) {
      console.error("Failed to update address:", error);
      alert("Failed to update details. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadMissingDocs = async () => {
    const filesToUpload = Object.entries(uploadFiles).filter(
      ([_, file]) => !!file,
    ) as [string, File][];
    if (filesToUpload.length === 0) {
      toast.error("Please select at least one document to upload.");
      return;
    }

    setIsUploadingDocs(true);
    try {
      const { apiClient } = await import("@/lib/api");
      for (const [type, file] of filesToUpload) {
        await apiClient.uploadDocument(type, file);
      }
      toast.success("Documents uploaded successfully!");
      window.location.reload();
    } catch (err: any) {
      console.error(err);
      toast.error(
        err.message || "Failed to upload documents. Please try again.",
      );
    } finally {
      setIsUploadingDocs(false);
    }
  };

  // Shown under Personal Details, and on the Reapply/Reloan form until both are verified.
  const kycFields = (
    <>
      {/* Aadhaar Field with DigiLocker Verification System */}
      <div id="identity-verification" className="space-y-2.5 scroll-mt-40">
        <div className="flex justify-between items-center px-1">
          <label className="text-[15px] font-medium text-[#111827] block">
            Aadhaar Card Number
          </label>
          {aadhaarDigilockerStatus === "CONSENT_COMPLETED" ? (
            <span className="flex items-center text-xs font-bold text-green-600 bg-green-50 px-2.5 py-1 rounded-full border border-green-200">
              <ShieldCheck className="w-4 h-4 mr-1 shrink-0 text-green-600" />
              Verified
            </span>
          ) : (
            <span className="text-xs font-bold text-red-600 bg-red-50 px-2.5 py-1 rounded-full border border-red-200">
              Not verified
            </span>
          )}
        </div>
        <div className="relative group">
          <input
            type="text"
            value={
              aadhaarDigilockerStatus === "CONSENT_COMPLETED"
                ? maskAadhaar(userAadhaar) || "Not Verified"
                : userAadhaar
            }
            onChange={(e) => {
              if (aadhaarDigilockerStatus !== "CONSENT_COMPLETED") {
                const raw = e.target.value.replace(/\D/g, "").slice(0, 12);
                setUserAadhaar(raw);
                // A different number is a different attempt.
                setKycWatch(0);
              }
            }}
            placeholder="Enter 12-digit Aadhaar Number"
            className={`w-full rounded-2xl px-6 py-4 font-medium outline-none transition-all pr-12 ${aadhaarDigilockerStatus === "CONSENT_COMPLETED"
              ? "bg-[#F3F4F6] border-none text-gray-500 cursor-default"
              : "bg-white border border-gray-300 text-gray-900 focus:border-red-500 focus:ring-2 focus:ring-red-100"
              }`}
            readOnly={aadhaarDigilockerStatus === "CONSENT_COMPLETED"}
          />
          <div className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400">
            {aadhaarDigilockerStatus === "CONSENT_COMPLETED" ? (
              <Lock size={18} />
            ) : (
              <CreditCard size={18} />
            )}
          </div>
        </div>
        {aadhaarDigilockerStatus !== "CONSENT_COMPLETED" &&
          userAadhaar.trim().length > 0 &&
          userAadhaar.replace(/\D/g, "").length !== 12 && (
            <p className="text-red-500 text-xs mt-1 px-1 font-medium">
              Please enter a valid 12-digit Aadhaar number.
            </p>
          )}
        {!isAadhaarVerified && <VerificationNote message={aadhaarIssue} />}
      </div>

      {/* PAN — verified through the same DigiLocker consent as the Aadhaar */}
      <div className="space-y-2.5">
        <div className="flex justify-between items-center px-1">
          <label
            htmlFor="dashboard-pan"
            className="text-[15px] font-medium text-[#111827] block"
          >
            PAN Number
          </label>
          {isPanVerified ? (
            <span className="flex items-center text-xs font-bold text-green-600 bg-green-50 px-2.5 py-1 rounded-full border border-green-200">
              <ShieldCheck className="w-4 h-4 mr-1 shrink-0 text-green-600" />
              Verified
            </span>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleDigilockerSubmit}
                disabled={isRequestingDigilocker || !canOpenDigilocker}
                className="text-xs font-bold text-green-700 hover:underline disabled:text-gray-400 disabled:no-underline cursor-pointer"
              >
                {isRequestingDigilocker ? "Opening..." : "Verify PAN"}
              </button>
              <span className="text-xs font-bold text-red-600 bg-red-50 px-2.5 py-1 rounded-full border border-red-200">
                Not verified
              </span>
            </div>
          )}
        </div>
        <div className="relative group">
          <input
            id="dashboard-pan"
            type="text"
            value={userPan}
            onChange={(e) =>
              setUserPan(
                e.target.value
                  .replace(/[^A-Za-z0-9]/g, "")
                  .slice(0, 10)
                  .toUpperCase(),
              )
            }
            placeholder={
              "Enter 10-character PAN"
            }
            className={`w-full rounded-2xl px-6 py-4 font-medium outline-none transition-all pr-12 ${canEnterPan
              ? "bg-white border border-gray-300 text-gray-900 focus:border-red-500 focus:ring-2 focus:ring-red-100"
              : "bg-[#F3F4F6] border-none text-gray-500 cursor-default"
              }`}
            readOnly={!canEnterPan}
          />
          <div className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400">
            {canEnterPan ? <CreditCard size={18} /> : <Lock size={18} />}
          </div>
        </div>
        {!isPanVerified && (
          <VerificationNote message={panIssue ?? savedPanIssue} />
        )}
      </div>

      {!isPanVerified && (
        <div className="space-y-2.5">
          <label
            htmlFor="dashboard-pan-name"
            className="text-[15px] font-medium text-[#111827] block px-1"
          >
            Name on PAN
          </label>
          <input
            id="dashboard-pan-name"
            type="text"
            value={userPanName}
            onChange={(e) => setUserPanName(e.target.value.toUpperCase())}
            maxLength={100}
            autoComplete="off"
            placeholder="Enter your name as printed on your PAN card"
            className={`w-full rounded-2xl px-6 py-4 font-medium outline-none transition-all ${canEnterPan
              ? "bg-white border border-gray-300 text-gray-900 focus:border-red-500 focus:ring-2 focus:ring-red-100"
              : "bg-[#F3F4F6] border-none text-gray-500 cursor-default"
              }`}
            readOnly={!canEnterPan}
          />
          {userPanName && !hasValidPanName && (
            <p className="text-red-500 text-xs mt-1 px-1 font-medium">
              {PAN_NAME_ERROR}
            </p>
          )}
        </div>
      )}

      {/* One DigiLocker consent covers whichever of the two is still unverified */}
      {(!isAadhaarVerified || !isPanVerified) && (
        <div className="md:col-span-2 space-y-2">
          <button
            type="button"
            onClick={handleDigilockerSubmit}
            disabled={
              isRequestingDigilocker ||
              !canOpenDigilocker
            }
            className="w-full md:w-auto inline-flex items-center justify-center gap-2 h-12 px-8 rounded-xl bg-[#1c2b4f] hover:bg-[#16223f] text-white text-[15px] font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            {isRequestingDigilocker
              ? "Opening DigiLocker..."
              : isAadhaarVerified
                ? "Verify PAN with DigiLocker"
                : isPanVerified
                  ? "Verify Aadhaar with DigiLocker"
                  : "Verify Aadhaar & PAN with DigiLocker"}
          </button>
          <p className="text-gray-500 text-xs px-1 font-medium">
            {canOpenDigilocker
              ? `Select ${unverifiedDetails} on the DigiLocker consent screen.`
              : "Enter your 12-digit Aadhaar number, a valid PAN and the name on it to continue."}
          </p>
        </div>
      )}
    </>
  );

  const renderDashboardContent = () => (
    <div className="space-y-16">
      {unverifiedDetails && (
        <div
          role="alert"
          className="max-w-5xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-amber-50 border border-amber-200 rounded-3xl p-6"
        >
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-6 h-6 shrink-0 text-amber-600" />
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-gray-900">
                Verify your {unverifiedDetails}
              </h3>
              <p className="text-sm text-gray-600">
                Your {unverifiedDetails}{" "}
                {unverifiedDetails.includes(" and ") ? "are" : "is"} not verified yet. Please verify again
                with DigiLocker.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              document
                .getElementById("identity-verification")
                ?.scrollIntoView({ behavior: "smooth" })
            }
            className="shrink-0 h-11 px-6 rounded-xl bg-[#1c2b4f] hover:bg-[#16223f] text-white text-sm font-bold transition-colors"
          >
            Verify now
          </button>
        </div>
      )}
      {hasApplication && missingDocs.length > 0 && (
        <div className="bg-gradient-to-br from-[#FEF2F2] to-[#FFF7ED] border border-red-100 rounded-3xl p-6 md:p-8 shadow-[0_10px_35px_rgb(239,68,68,0.06)] space-y-6">
          <div className="flex flex-col md:flex-row items-start justify-between gap-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-red-600">
                <PlusCircle className="w-6 h-6 animate-pulse" />
                <h3 className="text-xl font-bold">
                  Action Required: Upload Missing Documents
                </h3>
              </div>
              <p className="text-sm text-gray-600 max-w-2xl leading-relaxed">
                Your application has been created but cannot be processed or
                exported to the LOS team because some required documents are
                missing. Please upload the required documents below to resume
                and complete your application.
              </p>
            </div>
            {isUploadingDocs && (
              <div className="flex items-center gap-2 text-red-600 font-bold bg-white px-4 py-2 rounded-xl shadow-sm border border-red-50 text-sm">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Uploading...</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {missingDocs.map((type) => {
              let label = "";
              let accept = "";
              let subtitle = "";
              if (type === "PAN") {
                label = "PAN Card";
                accept = ".jpg,.jpeg,.png,.pdf";
                subtitle = "Clear photo or PDF";
              } else if (type === "AADHAAR") {
                label = "Aadhaar Card";
                accept = ".jpg,.jpeg,.png,.pdf";
                subtitle = "Single PDF containing both side Aadhaar image";
              } else if (type === "PAY_SLIP") {
                label = "Salary Slip";
                accept = ".jpg,.jpeg,.png,.pdf";
                subtitle = "Last 3 months slip";
              } else if (type === "BANK_STATEMENT") {
                label = "Bank Statement";
                accept = ".pdf";
                subtitle = "Last 6 months (Unprotected PDF only)";
              }

              return (
                <div
                  key={type}
                  className="border border-dashed border-red-200 bg-white rounded-2xl p-4 flex flex-col justify-between items-center text-center space-y-3 hover:border-red-300 transition-colors"
                >
                  <div>
                    <p className="font-bold text-gray-800 text-sm">{label}</p>
                    <p className="text-[10px] text-gray-400 font-medium">
                      {subtitle}
                    </p>
                  </div>
                  <FileUpload
                    accept={accept}
                    onFileChange={(file) => {
                      setUploadFiles((prev) => ({ ...prev, [type]: file }));
                    }}
                    file={uploadFiles[type] || null}
                  />
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-2">
            <button
              onClick={handleUploadMissingDocs}
              disabled={
                isUploadingDocs ||
                missingDocs.some((type) => !uploadFiles[type])
              }
              className="bg-[#EF4444] text-white px-8 py-3.5 rounded-xl font-bold hover:bg-red-600 transition-all shadow-lg shadow-red-100 disabled:opacity-50 disabled:cursor-not-allowed text-[15px]"
            >
              {isUploadingDocs ? "Uploading documents..." : "Submit Documents"}
            </button>
          </div>
        </div>
      )}
      {/* Personal Details Section */}
      <section className="max-w-5xl">
        <h2 className="text-xl sm:text-2xl md:text-[28px] font-bold text-[#EF4444] mb-8">
          Personal Details
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8">
          {personalDetails.map((detail) => (
            <div key={detail.label} className="space-y-2.5">
              <label className="text-[15px] font-medium text-[#111827] block px-1">
                {detail.label}
              </label>
              <div className="relative group">
                <input
                  type="text"
                  value={detail.value}
                  readOnly
                  className="w-full bg-[#F3F4F6] border-none rounded-2xl px-6 py-4 text-gray-500 font-medium outline-none pr-12 cursor-default"
                />
                <div className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400">
                  <Lock size={18} />
                </div>
              </div>
            </div>
          ))}

          {kycFields}

          {/* Professional Email (Official) Field with Verification System */}
          <div className="space-y-2.5">
            <div className="flex justify-between items-center px-1">
              <label className="text-[15px] font-medium text-[#111827] block">
                Professional Email (Official)
              </label>
              {emailStatus === "verified" ? (
                <span className="flex items-center text-xs font-bold text-green-600 bg-green-50 px-2.5 py-1 rounded-full border border-green-200">
                  <ShieldCheck className="w-4 h-4 mr-1 shrink-0 text-green-600" />
                  Verified
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleSendEmailOtp}
                  disabled={
                    emailStatus === "sending" ||
                    emailStatus === "verifying" ||
                    emailResendIn > 0
                  }
                  className="text-xs font-bold text-green-700 hover:underline disabled:text-gray-400 disabled:no-underline cursor-pointer"
                >
                  {emailStatus === "sending"
                    ? "Sending..."
                    : emailResendIn > 0
                      ? `Resend in ${emailResendIn}s`
                      : emailStatus === "sent"
                        ? "Resend OTP"
                        : "Verify"}
                </button>
              )}
            </div>
            <div className="relative group">
              <input
                type="email"
                value={userProfessionalEmail}
                onChange={(e) => setUserProfessionalEmail(e.target.value)}
                placeholder="name@company.com"
                className={`w-full rounded-2xl px-6 py-4 font-medium outline-none transition-all pr-12 ${emailStatus === "verified"
                  ? "bg-[#F3F4F6] border-none text-gray-500 cursor-default"
                  : "bg-white border border-gray-300 text-gray-900 focus:border-red-500 focus:ring-2 focus:ring-red-100"
                  }`}
                readOnly={emailStatus === "verified"}
              />
              <div className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400">
                {emailStatus === "verified" ? (
                  <Lock size={18} />
                ) : (
                  <Mail size={18} />
                )}
              </div>
            </div>

            {/* OTP verification input container */}
            <div
              className={`transition-all duration-500 ease-in-out overflow-hidden ${showEmailOtp
                ? "max-h-[140px] opacity-100 mt-3 translate-y-0"
                : "max-h-0 opacity-0 mt-0 -translate-y-4"
                }`}
            >
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-2">
                <InputOTP
                  maxLength={6}
                  value={emailOtp}
                  inputMode="numeric"
                  pattern="^[0-9]*$"
                  onChange={handleEmailOtpChange}
                  containerClassName="justify-between w-full gap-2"
                  disabled={
                    emailStatus === "verifying" || emailStatus === "verified"
                  }
                >
                  <InputOTPGroup className="flex-1 gap-1">
                    {[0, 1, 2, 3, 4, 5].map((index) => (
                      <InputOTPSlot
                        key={index}
                        index={index}
                        className={`w-full h-11 text-base transition-colors duration-200 bg-white rounded-lg border-gray-300 !ring-0 data-[active=true]:!ring-0 data-[active=true]:border-red-500 ${emailStatus === "verified"
                          ? "border-green-500 bg-green-50 text-green-700"
                          : ""
                          }`}
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
                <p
                  className={`text-xs font-medium ${emailStatus === "verified"
                    ? "text-green-600"
                    : "text-gray-500"
                    }`}
                >
                  {emailStatus === "verified"
                    ? "OTP verified successfully!"
                    : emailStatus === "verifying"
                      ? "Verifying OTP..."
                      : "Enter the 6-digit OTP sent to your email."}
                </p>
              </div>
            </div>
          </div>

          {/* Full width note for Professional Email */}
          {emailStatus !== "verified" && (
            <div className="col-span-1 md:col-span-2 -mt-4">
              <p className="text-gray-500 text-xs px-1 font-medium">
                Please enter an official work email address (for faster loan
                process, verify your professional email).
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Employment Details Section */}
      <section className="max-w-5xl">
        <h2 className="text-xl sm:text-2xl md:text-[28px] font-bold text-[#EF4444] mb-8">
          Employment Details
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8 mb-8">
          {employmentData.map((detail) => (
            <div key={detail.id} className="space-y-2.5">
              <label className="text-[15px] font-medium text-[#111827] block px-1">
                {detail.label}
              </label>
              <div className="relative group">
                {detail.id === "emp_4" && editingFields[detail.id] ? (
                  <div className="relative w-full">
                    <select
                      ref={(el) => {
                        inputRefs.current[detail.id] = el as any;
                      }}
                      value={detail.value === "-" ? "" : detail.value}
                      onChange={(e) =>
                        handleInputChange(
                          detail.id,
                          e.target.value,
                          "employment",
                        )
                      }
                      onBlur={() => handleBlur(detail.id)}
                      className="w-full border rounded-2xl px-6 py-4 font-medium outline-none pr-12 transition-all shadow-sm bg-white border-red-200 ring-2 ring-red-50 text-gray-900 appearance-none cursor-pointer"
                    >
                      <option value="" disabled>
                        Select Stability
                      </option>
                      <option value="VERY_UNSTABLE">Very Unstable</option>
                      <option value="SOMEWHAT_UNSTABLE">
                        Somewhat Unstable
                      </option>
                      <option value="NEUTRAL">Neutral</option>
                      <option value="STABLE">Stable</option>
                      <option value="VERY_STABLE">Very Stable</option>
                    </select>
                    <ChevronDown
                      className="absolute right-12 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                      size={20}
                    />
                  </div>
                ) : (
                  <input
                    ref={(el) => {
                      inputRefs.current[detail.id] = el;
                    }}
                    type="text"
                    value={detail.value}
                    onChange={(e) =>
                      handleInputChange(detail.id, e.target.value, "employment")
                    }
                    onBlur={() => handleBlur(detail.id)}
                    readOnly={
                      !editingFields[detail.id] ||
                      detail.id === "emp_1" ||
                      detail.id === "emp_3"
                    }
                    className={`w-full border rounded-2xl px-6 py-4 font-medium outline-none pr-12 transition-all shadow-sm ${editingFields[detail.id] &&
                      detail.id !== "emp_1" &&
                      detail.id !== "emp_3"
                      ? "bg-white border-red-200 ring-2 ring-red-50 text-gray-900"
                      : "bg-[#F9FAFB] border-gray-50 text-gray-700 cursor-default"
                      }`}
                  />
                )}
                {detail.id !== "emp_1" && detail.id !== "emp_3" && (
                  <button
                    onMouseDown={(e) => e.preventDefault()} // Prevents blur when clicking the button
                    onClick={() => toggleEdit(detail.id)}
                    className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 transition-colors p-1"
                  >
                    {editingFields[detail.id] ? (
                      <Check size={18} className="text-green-500" />
                    ) : (
                      <PencilLine size={18} />
                    )}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <button
          onClick={handleUpdateEmployment}
          className="bg-[#EF4444] text-white px-8 py-3.5 rounded-xl font-bold hover:bg-red-600 transition-all shadow-lg shadow-red-100 text-[15px]"
        >
          Update now
        </button>
      </section>

      {/* Address Details Section */}
      <section className="max-w-5xl">
        <h2 className="text-xl sm:text-2xl md:text-[28px] font-bold text-[#EF4444] mb-8">
          Address Details
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8 mb-8">
          {addressData.map((detail) => (
            <div key={detail.id} className="space-y-2.5">
              <label className="text-[15px] font-medium text-[#111827] block px-1">
                {detail.label}
              </label>
              <div className="relative group">
                <input
                  ref={(el) => {
                    inputRefs.current[detail.id] = el;
                  }}
                  type="text"
                  value={detail.value}
                  onChange={(e) =>
                    handleInputChange(detail.id, e.target.value, "address")
                  }
                  onBlur={() => handleBlur(detail.id)}
                  readOnly={!editingFields[detail.id]}
                  className={`w-full border rounded-2xl px-6 py-4 font-medium outline-none pr-12 transition-all shadow-sm ${editingFields[detail.id]
                    ? "bg-white border-red-200 ring-2 ring-red-50 text-gray-900"
                    : "bg-[#F9FAFB] border-gray-50 text-gray-700 cursor-default"
                    }`}
                />
                <button
                  onMouseDown={(e) => e.preventDefault()} // Prevents blur when clicking the button
                  onClick={() => toggleEdit(detail.id)}
                  className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 transition-colors p-1"
                >
                  {editingFields[detail.id] ? (
                    <Check size={18} className="text-green-500" />
                  ) : (
                    <PencilLine size={18} />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
        <button
          onClick={handleUpdateAddress}
          className="bg-[#EF4444] text-white px-8 py-3.5 rounded-xl font-bold hover:bg-red-600 transition-all shadow-lg shadow-red-100 text-[15px]"
        >
          Update now
        </button>
      </section>
    </div>
  );

  // Worked out from the current loans on every render, so the results are always up to date.
  const trackedLoans =
    trackedNumber === null
      ? []
      : loanHistoryData.filter((loan) =>
          loan.number.toLowerCase().includes(trackedNumber),
        );

  const renderTrackLoanContent = () => (
    <div className="max-w-5xl space-y-10">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-8">
        <div className="space-y-2.5">
          <label className="text-[15px] font-bold text-gray-900 block px-1">
            Reference number
          </label>
          <input
            type="text"
            placeholder="Enter reference number"
            value={searchQuery.appId}
            onChange={(e) =>
              setSearchQuery((prev) => ({ ...prev, appId: e.target.value }))
            }
            className="w-full bg-white border border-gray-200 rounded-xl px-6 py-4 text-gray-700 font-medium outline-none focus:ring-1 focus:ring-red-100 transition-all"
          />
        </div>
        <div className="space-y-2.5">
          <label className="text-[15px] font-bold text-gray-900 block px-1">
            Mobile number
          </label>
          <input
            type="text"
            placeholder="Enter mobile number"
            value={searchQuery.phone}
            onChange={(e) =>
              setSearchQuery((prev) => ({ ...prev, phone: e.target.value }))
            }
            className="w-full bg-white border border-gray-200 rounded-xl px-6 py-4 text-gray-700 font-medium outline-none focus:ring-1 focus:ring-red-100 transition-all"
          />
        </div>
      </div>
      <div>
        <button
          onClick={() => setTrackedNumber(searchQuery.appId.trim().toLowerCase())}
          className="bg-[#EF4444] text-white px-10 py-4 rounded-xl font-bold hover:bg-red-600 transition-all shadow-lg shadow-red-100"
        >
          Track now
        </button>
      </div>

      {trackedNumber !== null && (
        <div className="mt-8 space-y-4">
          {trackedLoans.length === 0 ? (
            <div className="p-6 bg-gray-50 rounded-2xl border border-gray-100">
              <p className="text-red-500 font-bold text-center">
                No application found with these details.
              </p>
            </div>
          ) : (
            trackedLoans.map((result) => {
              const rows: [string, React.ReactNode][] = [
                ["Reference Number", result.number],
                [
                  "Status",
                  <span
                    key="status"
                    className={`inline-block rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${statusBadgeClass(result.status)}`}
                  >
                    {formatApplicationStatus(result.status)}
                  </span>,
                ],
                ["Requested Amount", result.amount],
                ["Loan Amount", result.finnauxLoanAmount ?? "-"],
                // ["Net Payable", result.finnauxNetPayableAmount ?? "-"],
                // ["Loan Date", result.finnauxLoanDate],
                // ["Due Date", result.finnauxDueDate],
                // ["Last Update", result.lastUpdate],
              ];
              return (
                <div
                  key={result.id}
                  className="px-6 py-2 bg-gray-50 rounded-2xl border border-gray-100 divide-y divide-gray-200"
                >
                  {rows.map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-4 py-3"
                    >
                      <span className="font-bold">{label}:</span>
                      <span className="text-right text-gray-600">{value}</span>
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );

  const renderRepayLoanContent = () => (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-[28px] font-extrabold text-[#EF4444] tracking-tight">
          Repay Loan
        </h2>
      </div>

      {repayableLoans.length > 0 ? (
        <div className="grid gap-6">
          {repayableLoans.map((loan, index) => (
            <div
              key={loan.id || index}
              className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-x-6 gap-y-5 items-start p-4 sm:p-6 bg-white rounded-3xl border border-gray-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(239,68,68,0.08)] transition-all"
            >
              <div className="col-span-full flex justify-end">
                <button
                  type="button"
                  onClick={() => handleRefreshLoan(loan.rawId)}
                  disabled={refreshingLoanId !== null}
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RefreshCw
                    size={14}
                    className={
                      refreshingLoanId === loan.rawId ? "animate-spin" : ""
                    }
                  />
                  {refreshingLoanId === loan.rawId ? "Refreshing..." : "Refresh"}
                </button>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Loan Reference
                </p>
                <p className="text-[16px] font-bold text-gray-900">
                  {loan.number}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Requested Amount
                </p>
                <p className="text-[18px] font-extrabold text-[#111827]">
                  {loan.amount}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Loan Amount
                </p>
                <p className="text-[18px] font-extrabold text-[#111827]">
                  {loan.finnauxLoanAmount ?? "-"}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Net Payable
                </p>
                <p className="text-[18px] font-extrabold text-[#111827]">
                  {loan.finnauxNetPayableAmount ?? "-"}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Loan Date
                </p>
                <p className="text-[16px] font-bold text-gray-900">
                  {loan.finnauxLoanDate}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Due Date
                </p>
                <p className="text-[16px] font-bold text-gray-900">
                  {loan.finnauxDueDate}
                </p>
              </div>
              {/* <div className="space-y-1">
                <p className="text-[12px] font-bold text-gray-400 uppercase tracking-wider">
                  Status
                </p>
                Every card here is a disbursed or completed loan, so one look fits both.
                <span className="inline-block text-[11px] px-3 py-1 rounded-full font-bold uppercase tracking-wider bg-emerald-100 text-emerald-700">
                  {formatApplicationStatus(loan.status)}
                </span>
              </div> */}
              {/* Repayment collection account: static UPI QR plus bank details. */}
              <div className="col-span-full rounded-2xl border border-gray-100 bg-gray-50 p-4 sm:p-5 space-y-3">
                <p className="text-sm font-extrabold text-gray-900">
                  Payment details
                </p>
                <div className="flex flex-wrap justify-center gap-6">
                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <a
                      href={REPAYMENT_QR_SRC}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open the UPI QR code in full size"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={REPAYMENT_QR_SRC}
                        alt="Scan and pay with any UPI app: naveen8665@idfcbank"
                        width={900}
                        height={1390}
                        className="w-48 h-auto rounded-lg bg-white"
                      />
                    </a>
                    <a
                      href={REPAYMENT_QR_SRC}
                      download="NaveenFinance-UPI-QR.png"
                      className="inline-flex items-center gap-1 text-xs font-bold text-gray-600 hover:text-gray-900 underline"
                    >
                      <Download size={12} />
                      Download QR
                    </a>
                  </div>
                  <div className="flex-1 basis-[320px] min-w-0 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-6 gap-y-4 text-sm content-start">
                    {REPAYMENT_DETAILS.map((detail) => (
                      <div key={detail.label}>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-400">
                          {detail.label}
                        </p>
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-gray-900 min-w-0 [overflow-wrap:anywhere]">
                            {detail.value}
                          </p>
                          {detail.copyable && (
                            <button
                              type="button"
                              aria-label={`Copy ${detail.label}`}
                              onClick={() => copyRepaymentDetail(detail)}
                              className="text-gray-400 hover:text-gray-900 transition-colors"
                            >
                              <Copy size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <p className="text-xs font-medium text-gray-500">
                  Scan the QR with any UPI app, or transfer to the account
                  above. Mention your loan reference {loan.number} in the
                  payment remarks. For help, call{" "}
                  <a href="tel:+919266328731" className="underline font-bold">
                    +91 92663 28731
                  </a>
                  .
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="py-20 text-center bg-gray-50 rounded-3xl border border-gray-100 flex flex-col items-center justify-center">
          <div className="w-20 h-20 bg-white rounded-full flex items-center justify-center mb-5 shadow-sm border border-gray-100">
            <Wallet className="w-8 h-8 text-gray-400" />
          </div>
          <p className="text-gray-500 font-medium text-lg">
            You do not currently have any active loans requiring repayment.
          </p>
        </div>
      )}
    </div>
  );

  const renderLoanHistoryContent = () => (
    <div className="max-w-5xl space-y-10">
      <div className="flex items-center justify-between">
        <h2 className="text-[28px] font-extrabold text-[#111827] tracking-tight text-[#EF4444]">
          Loan History
        </h2>
      </div>

      <div className="bg-white rounded-[2.5rem] border border-gray-100 shadow-[0_15px_50px_-15px_rgba(0,0,0,0.05)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-gray-50 bg-gray-50/30">
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Action
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Loan Reference
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Status
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Loan Type
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Requested Amount
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Loan Amount
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Net Payable
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Loan Date
                </th>
                <th className="px-4 md:px-5 py-4 md:py-5 text-[12px] md:text-[13px] font-bold text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Due Date
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {loanHistoryData.length > 0 ? (
                loanHistoryData.map((loan) => (
                  <tr
                    key={loan.id}
                    className="group hover:bg-red-50/20 transition-all"
                  >
                    <td className="px-4 md:px-5 py-6">
                      <div className="flex items-center gap-2">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Reapply, loan ${loan.number}`}
                              onClick={() => openTab(REAPPLY_TAB)}
                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition-colors"
                            >
                              <ArrowUpRight size={16} />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent sideOffset={6} className="font-semibold">
                            Reapply
                          </TooltipContent>
                        </Tooltip>
                        {isSyncableApplication(loan) && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Refresh details of loan ${loan.number}`}
                                onClick={() => handleRefreshLoan(loan.rawId)}
                                disabled={refreshingLoanId !== null}
                                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-gray-600 hover:bg-gray-700 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <RefreshCw
                                  size={16}
                                  className={
                                    refreshingLoanId === loan.rawId
                                      ? "animate-spin"
                                      : ""
                                  }
                                />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent sideOffset={6} className="font-semibold">
                              Refresh loan details
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </td>
                    <td className="px-4 md:px-5 py-6">
                      <div className="flex items-center gap-2">
                        <p className="text-[15px] font-extrabold text-[#111827]">
                          {loan.number}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 md:px-5 py-6">
                      <span
                        className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${statusBadgeClass(loan.status)}`}
                      >
                        {formatApplicationStatus(loan.status)}
                      </span>
                    </td>
                    <td className="px-4 md:px-5 py-6">
                      <div className="flex items-center gap-2">
                        <p className="text-[15px]  text-gray-600">
                          {loan.type}
                        </p>
                        <p className="text-[12px] text-gray-500"></p>
                      </div>
                    </td>
                    <td className="px-4 md:px-5 py-6 text-[15px] font-bold text-[#111827] whitespace-nowrap">
                      {loan.amount}
                    </td>
                    <td className="px-4 md:px-5 py-6 text-[15px] font-bold text-[#111827] whitespace-nowrap">
                      {loan.finnauxLoanAmount ?? "-"}
                    </td>
                    <td className="px-4 md:px-5 py-6 text-[15px] font-bold text-[#111827] whitespace-nowrap">
                      {loan.finnauxNetPayableAmount ?? "-"}
                    </td>
                    <td className="px-4 md:px-5 py-6 text-gray-600 font-medium whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Calendar size={14} className="text-gray-300" />
                        <span className="text-[14px]">{loan.finnauxLoanDate}</span>
                      </div>
                    </td>
                    <td className="px-4 md:px-5 py-6 text-gray-600 font-medium whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Calendar size={14} className="text-gray-300" />
                        <span className="text-[14px]">{loan.finnauxDueDate}</span>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={9}
                    className="px-8 py-12 text-center text-gray-500 font-medium"
                  >
                    No loan history found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer simple summary */}
        <div className="bg-gray-50/50 px-8 py-4 border-t border-gray-50">
          <p className="text-xs font-medium text-gray-400">
            Showing {loanHistoryData.length} loan records found in your account.
          </p>
        </div>
      </div>
    </div>
  );

  const renderSupport = () => (
    <div className="space-y-12">
      <h2 className="text-xl sm:text-2xl md:text-[28px] font-bold text-[#EF4444]">
        Connect us
      </h2>

      <div className="flex flex-col md:flex-row items-start gap-12 md:gap-24">
        <div className="flex items-center gap-5">
          <div className="w-14 h-14 rounded-full overflow-hidden border-2 border-red-50 flex-shrink-0 bg-gray-50">
            <img
              src="/support.png"
              alt="Support"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-0.5">
            <p className="text-[17px] font-bold text-gray-900">
              Call us: +91 92663 28731
            </p>
            <p className="text-[13px] text-gray-500 font-medium">
              Mon- Fri | 9:00AM to 10:00PM
            </p>
          </div>
        </div>

        <div className="flex items-center gap-5">
          <div className="w-14 h-14 bg-[#1D4E89] rounded-2xl flex items-center justify-center text-white shadow-lg flex-shrink-0">
            <Mail size={24} />
          </div>
          <div>
            <p className="text-[17px] font-bold text-gray-900">
              Email: customerservice@loaninneed.in
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-6 pt-4">
        <div className="flex items-center gap-3">
          <div className="bg-[#25D366] p-1.5 rounded-full text-white">
            <MessageCircle size={18} fill="currentColor" />
          </div>
          <p className="text-[15px] font-bold text-gray-900">WhatsApp us</p>
        </div>
        <button
          onClick={() =>
            window.open(
              "https://api.whatsapp.com/send/?phone=919217364584&text=Hi%20I%20have%20applied%20for%20a%20loan.%20I%20have%20a%20query.%20Please%20assist&type=phone_number&app_absent=0",
              "_blank",
            )
          }
          className="bg-[#25D366] text-white px-10 py-3.5 rounded-2xl font-bold hover:bg-green-600 transition-all shadow-lg shadow-green-100 text-[15px]"
        >
          Click here
        </button>
      </div>
    </div>
  );

  // Both tabs open the same form — the heading says which of the two the customer is doing.
  // When they are not eligible the form is replaced, in this same pane, by the reason: the
  // applications holding them up, each with its status and the date it was filed.
  const renderApplyAgainContent = (
    mode: typeof REAPPLY_TAB | typeof RELOAN_TAB,
  ) => {
    const isReloan = mode === RELOAN_TAB;
    const block = isReloan ? reloanBlock : reapplyBlock;

    return (
      <div className="max-w-5xl space-y-10">
        <div className="flex flex-col gap-1">
          <h2 className="text-[28px] font-extrabold text-[#EF4444] tracking-tight">
            {isReloan ? "Reloan" : "Reapply"}
          </h2>
          <p className="text-[14px] text-gray-500 font-medium">
            {block
              ? isReloan
                ? "Here is where your reloan stands."
                : "Here is where your next application stands."
              : isReloan
                ? "You have completed your previous loan — apply for your next one below."
                : "Start a fresh loan application. Your verified details are carried over."}
          </p>
        </div>

        {!loanApplications ? (
          // The profile has not landed yet, so eligibility is genuinely unknown. Showing the
          // form here would invite a customer into something they may not be allowed to
          // submit; showing a refusal would be a guess. So: neither, until we know.
          <div className="py-16 text-center text-sm font-medium text-gray-400">
            Loading your loan details…
          </div>
        ) : internalIssue ? (
          <InternalIssueNotice />
        ) : block ? (
          <EligibilityNotice block={block} aadhaarNumber={profileAadhaar} />
        ) : (
          <ReloanFlow
            isKycVerified={isAadhaarVerified && isPanVerified}
            aadhaarNumber={userAadhaar}
            panNumber={userPan}
            kycFields={kycFields}
          />
        )}
      </div>
    );
  };

  // Access check still running, or it failed and a redirect is on its way. Either way
  // the dashboard itself must not be on screen, not even for a frame.
  if (accessState !== "granted") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-red-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white pt-24 sm:pt-32 md:pt-40 pb-12 md:pb-24 px-4 md:px-12 lg:px-24">
      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row gap-8 lg:gap-16">
        {/* Sidebar */}
        <aside className="w-full lg:w-72 lg:sticky lg:top-40 h-fit self-start">
          <div className="bg-white rounded-[2rem] p-4 shadow-[0_8px_40px_rgb(0,0,0,0.06)] border border-gray-100 flex flex-col h-fit space-y-2">
            <nav className="space-y-1">
              {sidebarItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    openTab(item.id);
                  }}
                  className={`w-full flex items-center gap-4 px-6 py-4 rounded-2xl transition-all font-medium ${activeTab === item.id
                    ? "bg-[#EF4444] text-white shadow-lg shadow-red-200"
                    : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                    }`}
                >
                  {item.icon}
                  <span className="text-[15px]">{item.name}</span>
                </button>
              ))}
            </nav>

            <div className="pt-2 border-t border-gray-50">
              <button
                className="w-full flex items-center gap-4 px-6 py-4 rounded-2xl transition-all font-bold text-gray-500 hover:bg-red-50 hover:text-red-600 group"
                onClick={() => {
                  localStorage.removeItem("authToken");
                  localStorage.removeItem("userData");
                  window.location.replace(getLinkWithRef("/"));
                }}
              >
                <LogOut
                  size={20}
                  className="group-hover:translate-x-1 transition-transform"
                />
                <span className="text-[15px]">Log out</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1">
          {activeTab === "Dashboard" ? (
            renderDashboardContent()
          ) : activeTab === "Track loan" ? (
            renderTrackLoanContent()
          ) : activeTab === REAPPLY_TAB || activeTab === RELOAN_TAB ? (
            renderApplyAgainContent(activeTab)
          ) : activeTab === "Repay loan" ? (
            renderRepayLoanContent()
          ) : activeTab === "Loan history" ? (
            renderLoanHistoryContent()
          ) : activeTab === "Support" ? (
            renderSupport()
          ) : (
            <div className="text-center py-20 text-gray-400">
              Content for {activeTab} coming soon...
            </div>
          )}
        </main>
      </div>
      {digilockerSession && (
        <DigilockerModal
          session={digilockerSession}
          popup={digilockerPopup}
          onClose={handleDigilockerCancel}
          onComplete={handleDigilockerComplete}
          onReopen={handleDigilockerReopen}
          waitForPan={!isPanVerified}
        />
      )}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="w-10 h-10 text-red-600 animate-spin" />
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
