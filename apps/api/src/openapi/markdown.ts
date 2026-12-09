/**
 * The API reference as Markdown (docs/api/reference.md), made from the OpenAPI document so the two always agree.
 */

type Json = Record<string, unknown>;
type Op = {
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: { name: string; in: string; required?: boolean; description?: string; schema?: Json }[];
  requestBody?: { content: Record<string, { schema?: Json }> };
  responses?: Record<string, { description?: string; $ref?: string; content?: Record<string, unknown> }>;
  security?: Record<string, string[]>[];
};

const typeOf = (s: Json | undefined): string => {
  if (!s) return "any";
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(" \\| ");
  if (s.const !== undefined) return JSON.stringify(s.const);
  const alts = (s.anyOf ?? s.oneOf) as Json[] | undefined;
  if (alts) return alts.map(typeOf).join(" \\| ");
  if (s.type === "array") return `${typeOf(s.items as Json | undefined)}[]`;
  if (Array.isArray(s.type)) return s.type.join(" \\| ");
  return typeof s.type === "string" ? s.type : "object";
};

const cell = (t: string | undefined): string => (t ?? "").replace(/\|/g, "\\|").replace(/\n+/g, " ");

/** Purpose: the fields of a JSON body schema as table rows, one level deep. */
function fields(schema: Json | undefined): string[] {
  if (!schema) return [];
  const props = schema.properties as Record<string, Json> | undefined;
  if (!props) {
    const alts = (schema.anyOf ?? schema.oneOf) as Json[] | undefined;
    if (alts) return alts.flatMap((a, i) => [`| *one of, form ${i + 1}* | | | |`, ...fields(a)]);
    return [`| *(body)* | ${cell(typeOf(schema))} | yes | |`];
  }
  const required = (schema.required as string[] | undefined) ?? [];
  return Object.entries(props).map(
    ([k, v]) =>
      `| \`${k}\` | ${cell(typeOf(v))} | ${required.includes(k) ? "yes" : "no"} | ${cell(v.description as string)} |`,
  );
}

/**
 * Purpose: render an OpenAPI document built by `buildOpenApi` as Markdown, grouped by tag.
 * Inputs: the document. Output: the Markdown text.
 */
export function referenceMarkdown(spec: Json): string {
  const paths = spec.paths as Record<string, Record<string, Op>>;
  const tags = spec.tags as { name: string; description: string }[];
  const out: string[] = [
    "# MobSimLab REST API reference",
    "",
    "<!-- Generated from the code by apps/api/test/openapi.test.ts (UPDATE_API_DOCS=1). Do not edit by hand. -->",
    "",
    "How to sign in, send changes and read errors: [README.md](README.md). The same reference as OpenAPI 3.1:",
    "[openapi.json](openapi.json), also served by every instance at `/api/openapi.json`.",
    "",
  ];
  for (const tag of tags) out.push(`- [${tag.name}](#${tag.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")})`);
  out.push("");
  for (const tag of tags) {
    out.push(`## ${tag.name}`, "", tag.description, "");
    for (const [path, methods] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!op.tags?.includes(tag.name)) continue;
        out.push(`### \`${method.toUpperCase()} ${path}\``, "", op.summary ?? "", "");
        if (op.description) out.push(op.description, "");
        const params = op.parameters ?? [];
        if (params.length) {
          out.push("| Parameter | In | Type | Required | About |", "| --- | --- | --- | --- | --- |");
          for (const p of params)
            out.push(
              `| \`${p.name}\` | ${p.in} | ${cell(typeOf(p.schema))} | ${p.required ? "yes" : "no"} | ${cell(p.description)} |`,
            );
          out.push("");
        }
        const content = op.requestBody?.content ?? {};
        for (const [media, { schema }] of Object.entries(content)) {
          if (media === "application/json") {
            out.push("Body (JSON):", "", "| Field | Type | Required | About |", "| --- | --- | --- | --- |");
            out.push(...fields(schema), "");
          } else out.push(`Body: \`${media}\`.`, "");
        }
        const answers = Object.entries(op.responses ?? {}).filter(([, r]) => !r.$ref);
        for (const [code, r] of answers) {
          const media = Object.keys(r.content ?? {});
          out.push(
            `Answer \`${code}\`${media.length ? ` (${media.join(", ")})` : ""}: ${r.description ?? ""}`,
            "",
          );
        }
      }
    }
  }
  return `${out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}
