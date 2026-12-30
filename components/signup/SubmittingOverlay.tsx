import { Loader2 } from "lucide-react";

/** Covers the page while an application is being submitted. `stage` null hides it. */
export function SubmittingOverlay({ stage }: { stage: string | null }) {
  if (!stage) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 px-4">
      <div
        role="status"
        className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-xl"
      >
        <Loader2 className="mx-auto mb-5 h-12 w-12 animate-spin text-red-600" />
        <h3 className="mb-2 text-xl font-bold text-[#1c2b4f]">
          Submitting your application
        </h3>
        <p className="text-sm font-medium text-gray-600">{stage}</p>
        <p className="mt-4 text-xs text-gray-500">
          Please do not close or refresh this page.
        </p>
      </div>
    </div>
  );
}
