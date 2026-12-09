// Fields (areas of mathematics) for each problem, from LeftToSolve's catalogue: data/catalog.json,
// data/extra.json, data/extra2.json and data/extra3.json.gz upstream. The files come in different shapes:
//   catalog, extra: { problems: [{ id, fields: string[] }] }
//   extra2:         { rows: [[id, title, …, fields, …]] }            (fields at index 3)
//   extra3:         { rows: [[mathoverflowNumber, title, fields, …]] } (MathOverflow; our id is mo-<number>)
// Anything in another shape is skipped, never fatal: the sync must not fail because a catalogue changed.

export type CatalogFiles = { catalog?: unknown; extra?: unknown; extra2?: unknown; extra3?: unknown };

const NO_FIELD = new Set(['uncategorised', 'uncategorized', 'unclassified', 'other']);
const MAX_FIELDS = 10;

function clean(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const f of v) {
    if (typeof f !== 'string') continue;
    const t = f.trim();
    if (!t || t.length > 80 || NO_FIELD.has(t.toLowerCase()) || out.includes(t)) continue;
    out.push(t);
  }
  return out.slice(0, MAX_FIELDS);
}

const listOf = (file: unknown, key: 'problems' | 'rows'): unknown[] => {
  const v = file && typeof file === 'object' ? (file as Record<string, unknown>)[key] : undefined;
  return Array.isArray(v) ? v : [];
};

/** Problem id → its fields. The first file that lists a problem wins (catalog, extra, extra2, extra3). */
export function fieldIndex(files: CatalogFiles): Map<string, string[]> {
  const ix = new Map<string, string[]>();
  const add = (id: unknown, fields: unknown) => {
    if (typeof id !== 'string' || !id || ix.has(id)) return;
    const f = clean(fields);
    if (f.length) ix.set(id, f);
  };
  for (const file of [files.catalog, files.extra])
    for (const p of listOf(file, 'problems')) if (p && typeof p === 'object') add((p as { id?: unknown }).id, (p as { fields?: unknown }).fields);
  for (const r of listOf(files.extra2, 'rows')) if (Array.isArray(r)) add(r[0], r[3]);
  for (const r of listOf(files.extra3, 'rows'))
    if (Array.isArray(r) && (typeof r[0] === 'number' || (typeof r[0] === 'string' && /^[0-9]+$/.test(r[0])))) add(`mo-${r[0]}`, r[2]);
  return ix;
}

/** Same fields, same order. */
export const sameFields = (a: string[] | undefined, b: string[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
