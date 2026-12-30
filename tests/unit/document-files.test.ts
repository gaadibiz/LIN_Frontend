import { expect, test } from "@playwright/test";
import { getDocumentFileError } from "../../lib/document-files";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n");

const file = (body: Uint8Array<ArrayBuffer>, name: string, type: string) =>
  new File([body], name, { type });

test("accepts PNG, JPG and PDF files", async () => {
  expect(await getDocumentFileError(file(PNG, "a.png", "image/png"))).toBeNull();
  expect(await getDocumentFileError(file(JPG, "a.JPG", "image/jpeg"))).toBeNull();
  expect(await getDocumentFileError(file(JPG, "a.jpeg", "image/jpeg"))).toBeNull();
  expect(await getDocumentFileError(file(PDF, "a.pdf", "application/pdf"))).toBeNull();
});

test("rejects every other file type", async () => {
  for (const [name, type] of [
    ["a.webp", "image/webp"],
    ["a.heic", "image/heic"],
    ["a.zip", "application/zip"],
    ["a.docx", ""],
    ["a.pdf.exe", "application/pdf"],
    ["pdf", ""],
  ]) {
    expect(await getDocumentFileError(file(PDF, name, type))).toContain("PNG, JPG, PDF");
  }
});

test("rejects a renamed file whose contents do not match", async () => {
  const text = new TextEncoder().encode("not a document");
  expect(await getDocumentFileError(file(text, "a.pdf", "application/pdf"))).not.toBeNull();
  expect(await getDocumentFileError(file(PDF, "a.png", "image/png"))).not.toBeNull();
  expect(await getDocumentFileError(file(new Uint8Array(), "a.pdf", "application/pdf"))).not.toBeNull();
});

test("a field can narrow the list but not widen it", async () => {
  expect(await getDocumentFileError(file(PNG, "a.png", "image/png"), ".pdf")).toContain("Allowed: PDF.");
  expect(await getDocumentFileError(file(PDF, "a.pdf", "application/pdf"), ".pdf")).toBeNull();
  expect(await getDocumentFileError(file(PDF, "a.zip", "application/zip"), ".zip,.pdf")).not.toBeNull();
});
