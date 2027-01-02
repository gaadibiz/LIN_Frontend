import LegalPage from "@/components/LegalPage";
import termsConditions from "@/lib/legal/terms-conditions.json";

// The content is hardcoded in lib/legal, not read from Sanity.
export default function TermsAndConditionsPage() {
  return <LegalPage page={termsConditions} />;
}
