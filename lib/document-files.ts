/** The only file types that may be uploaded anywhere in the app. */
const DOCUMENT_TYPES = [
  {
    label: "PNG",
    mimeType: "image/png",
    extensions: [".png"],
    matches: (bytes: Uint8Array) =>
      startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    label: "JPG",
    mimeType: "image/jpeg",
    extensions: [".jpg", ".jpeg"],
    matches: (bytes: Uint8Array) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  },
  {
    label: "PDF",
    mimeType: "application/pdf",
    extensions: [".pdf"],
    // PDF readers allow the header to sit anywhere in the first 1024 bytes.
    matches: (bytes: Uint8Array) =>
      String.fromCharCode(...bytes).includes("%PDF-"),
  },
];

const HEADER_BYTES = 1024;

export const DOCUMENT_MIME_TYPES = DOCUMENT_TYPES.map((type) => type.mimeType);
export const DOCUMENT_ACCEPT = DOCUMENT_TYPES.flatMap(
  (type) => type.extensions,
).join(",");

function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * Checks a chosen file against `accept`, which can narrow the PNG/JPG/PDF list
 * but never widen it. The `accept` attribute alone is only a hint to the file
 * picker, and a file's MIME type is derived from its name, so the contents are
 * checked too. Returns an error message, or null when the file is allowed.
 */
export async function getDocumentFileError(
  file: File,
  accept: string = DOCUMENT_ACCEPT,
): Promise<string | null> {
  const tokens = accept.split(",").map((token) => token.trim().toLowerCase());
  const allowed = DOCUMENT_TYPES.filter((type) =>
    [type.mimeType, ...type.extensions].some((token) => tokens.includes(token)),
  );
  const labels = allowed.map((type) => type.label).join(", ");

  const name = file.name.toLowerCase();
  const type = allowed.find(({ extensions }) =>
    extensions.some((extension) => name.endsWith(extension)),
  );
  if (!type || (file.type && file.type !== type.mimeType)) {
    return `Invalid file type. Allowed: ${labels}.`;
  }

  try {
    const header = await file.slice(0, HEADER_BYTES).arrayBuffer();
    return type.matches(new Uint8Array(header))
      ? null
      : `This file is not a valid ${type.label}. Allowed: ${labels}.`;
  } catch {
    return "This file could not be read. Please choose it again.";
  }
}
