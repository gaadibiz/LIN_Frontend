import LegalPage from "@/components/LegalPage";
import privacyPolicy from "@/lib/legal/privacy-policy.json";

// The content is hardcoded in lib/legal, not read from Sanity.
export default function PrivacyPolicyPage() {
  return <LegalPage page={privacyPolicy} />;
}
