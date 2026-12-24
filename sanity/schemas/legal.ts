import { defineArrayMember, defineField, defineType } from "sanity";

// A simple text table. The first row is rendered as the header.
const legalTable = defineArrayMember({
  name: "legalTable",
  title: "Table",
  type: "object",
  fields: [
    defineField({
      name: "rows",
      title: "Rows (first row is the header)",
      type: "array",
      of: [
        defineArrayMember({
          name: "legalTableRow",
          title: "Row",
          type: "object",
          fields: [
            defineField({
              name: "cells",
              title: "Cells",
              type: "array",
              of: [{ type: "text", rows: 3 }],
            }),
          ],
          preview: {
            select: { cells: "cells" },
            prepare: ({ cells }) => ({ title: (cells || []).join(" | ") }),
          },
        }),
      ],
    }),
  ],
  preview: {
    select: { rows: "rows" },
    prepare: ({ rows }) => ({ title: `Table (${rows?.length ?? 0} rows)` }),
  },
});

export default defineType({
  name: "legal",
  title: "Legal Pages",
  type: "document",
  fields: [
    defineField({
      name: "title",
      title: "Title",
      type: "string",
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: "lastUpdated",
      title: "Last Updated",
      type: "date",
      options: {
        dateFormat: "YYYY-MM-DD",
      },
    }),
    defineField({
      name: "content",
      title: "Content",
      type: "array",
      of: [{ type: "block" }, legalTable],
      validation: (rule) => rule.required(),
    }),
  ],
  preview: {
    select: {
      title: "title",
      subtitle: "lastUpdated",
    },
  },
});
