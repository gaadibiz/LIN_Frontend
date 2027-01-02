import { PortableText, type PortableTextBlock } from "next-sanity";
import { legalPortableTextComponents } from "@/components/LegalPortableText";

export interface LegalDocument {
  title: string;
  lastUpdated: string;
  content: unknown[];
}

export default function LegalPage({ page }: { page: LegalDocument }) {
  const formattedDate = new Date(page.lastUpdated).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <main className="min-h-screen md:mt-12 mt-24 pt-28 pb-4 px-4 sm:px-6 lg:px-8">
      <article className="mx-auto max-w-4xl">
        <header className="mb-10 border-b-2 border-gray-300 dark:border-gray-700 pb-8 text-center sm:text-left">
          <h1 className="mb-4 text-4xl font-bold tracking-tight text-gray-900 dark:text-white sm:text-5xl">
            {page.title}
          </h1>
          <p className="text-sm font-medium text-gray-500 dark:text-gray-400">
            Last updated: {formattedDate}
          </p>
        </header>

        <div className="mx-auto max-w-none text-gray-800 dark:text-gray-200">
          <PortableText
            value={page.content as PortableTextBlock[]}
            components={legalPortableTextComponents}
          />
        </div>
      </article>
    </main>
  );
}
