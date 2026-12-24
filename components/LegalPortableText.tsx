import { PortableTextComponents } from "@portabletext/react";
import Link from "next/link";

interface LegalTableValue {
  rows?: { _key: string; cells?: string[] }[];
}

const LINK_PATTERN =
  /(https?:\/\/[a-z0-9./-]*[a-z0-9]|www\.[a-z0-9.-]*[a-z0-9]|[a-z0-9._-]+@[a-z0-9.-]*[a-z0-9])/gi;

// Table cells are plain text, so turn urls and email addresses into links here.
function linkify(text: string) {
  return text.split(LINK_PATTERN).map((part, i) => {
    // split() with one capture group puts the matches at the odd indexes
    if (i % 2 === 0) return part;
    const href = part.includes("@")
      ? `mailto:${part}`
      : part.startsWith("www.")
        ? `https://${part}`
        : part;
    return (
      <a key={i} href={href} className="text-red-600 hover:text-red-700 hover:underline break-words">
        {part}
      </a>
    );
  });
}

function LegalTable({ value }: { value: LegalTableValue }) {
  const [head, ...body] = value.rows ?? [];
  if (!head) return null;
  return (
    <div className="my-6 overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-sm text-gray-700">
        <thead className="bg-gray-100 text-gray-900">
          <tr>
            {head.cells?.map((cell, i) => (
              <th key={i} scope="col" className="border border-gray-300 px-4 py-3 font-semibold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row) => (
            <tr key={row._key}>
              {row.cells?.map((cell, i) => (
                <td
                  key={i}
                  className={`whitespace-pre-line border border-gray-300 px-4 py-3 align-top ${
                    i === 0 ? "font-semibold text-gray-900" : ""
                  }`}
                >
                  {linkify(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const legalPortableTextComponents: PortableTextComponents = {
  types: {
    legalTable: LegalTable,
  },
  block: {
    normal: ({ children }) => <p className="mb-4 text-gray-700 leading-relaxed">{children}</p>,
    h1: ({ children }) => <h1 className="mt-8 mb-4 text-4xl font-bold text-gray-900">{children}</h1>,
    h2: ({ children }) => <h2 className="mt-8 mb-4 text-3xl font-semibold text-gray-900">{children}</h2>,
    h3: ({ children }) => <h3 className="mt-6 mb-3 text-2xl font-semibold text-gray-900">{children}</h3>,
    h4: ({ children }) => <h4 className="mt-6 mb-3 text-xl font-medium text-gray-900">{children}</h4>,
    blockquote: ({ children }) => (
      <blockquote className="border-l-4 border-red-500 bg-gray-50 p-4 mb-4 italic text-gray-700">
        {children}
      </blockquote>
    ),
  },
  list: {
    bullet: ({ children }) => <ul className="list-disc pl-6 mb-4 space-y-2 text-gray-700">{children}</ul>,
    number: ({ children }) => <ol className="list-decimal pl-6 mb-4 space-y-2 text-gray-700">{children}</ol>,
  },
  listItem: {
    bullet: ({ children }) => <li className="pl-1 leading-relaxed">{children}</li>,
    number: ({ children }) => <li className="pl-1 leading-relaxed">{children}</li>,
  },
  marks: {
    strong: ({ children }) => <strong className="font-bold text-gray-900">{children}</strong>,
    em: ({ children }) => <em className="italic">{children}</em>,
    link: ({ value, children }) => {
      const target = (value?.href || "").startsWith("http") ? "_blank" : undefined;
      return (
        <Link
          href={value?.href || "#"}
          target={target}
          rel={target === "_blank" ? "noopener noreferrer" : undefined}
          className="text-red-600 hover:text-red-700 hover:underline transition-colors"
        >
          {children}
        </Link>
      );
    },
  },
};
