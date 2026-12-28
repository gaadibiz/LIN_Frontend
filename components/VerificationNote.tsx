import { Info } from "lucide-react";

// Why a document is not verified, shown under its field. Renders nothing without a message.
export function VerificationNote({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mt-2 flex items-start gap-1.5 px-1 text-xs font-medium text-red-600"
    >
      <Info aria-hidden="true" className="mt-px h-4 w-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
