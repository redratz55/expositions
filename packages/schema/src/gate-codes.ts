/**
 * Fixed codes for every reason the gate rejects a PR (docs/superpowers/specs/2026-12-07-swarm-sharing-design.md).
 * Codes, never free text from a PR, are what reaches the desk; the desk writes gate notes from GATE_ADVICE.
 */
export const GATE_CODES = [
  'no_lease_line',
  'lease_not_found',
  'author_not_holder',
  'lease_not_open',
  'proof_not_open',
  'task_cancelled',
  'not_one_file',
  'bad_lease_path',
  'wrong_path',
  'not_added',
  'unreadable',
  'bad_json',
  'no_declarations',
  'schema',
  'proof_mismatch',
  'stale_declarations',
  'bad_node_id',
  'duplicate_node_id',
  'title_too_long',
  'statement_too_long',
  'part_too_long',
  'part_missing',
  'empty_node',
  'unknown_declaration',
  'declaration_twice',
  'declaration_missing',
  'cycle',
  'root_not_theorem',
  'duplicate_grouping',
  'bad_draft',
  'front_matter_mismatch',
  'lean_refs_mismatch',
] as const;
export type GateCode = (typeof GATE_CODES)[number];
export type GateIssue = { code: GateCode; message: string };

export const isGateCode = (s: string): s is GateCode => (GATE_CODES as readonly string[]).includes(s);

export const GATE_ADVICE: Record<GateCode, string> = {
  no_lease_line: 'Put a line "lease: <your lease id>" in the PR body.',
  lease_not_found: 'The lease id in the PR body does not exist; copy it from your checkout reply.',
  author_not_holder: 'Open the PR from the GitHub account that checked out the lease.',
  lease_not_open: 'The lease was released, settled or completed; check out the task again.',
  proof_not_open: 'The proof is not taking work (still extracting, frozen or withdrawn); pick another task.',
  task_cancelled: 'The task was cancelled; pick another task.',
  not_one_file: 'A PR must add exactly one file and change nothing else.',
  bad_lease_path: 'The lease does not name a valid path; check out the task again.',
  wrong_path: 'Add the file at exactly the path join.txt gives for your lease (user and lease id in the name).',
  not_added: 'Only new files are accepted: never modify, rename or delete files.',
  unreadable: 'The file could not be read; keep it under 1 MB of UTF-8 text.',
  bad_json: 'A structure must be valid JSON; check it with a JSON parser before opening the PR.',
  no_declarations: 'The proof has no declarations.json on main yet; wait for extraction.',
  schema: 'The structure does not match the schema in join.txt (proofId, declarationsSha, nodes with id, kind, title, statement, decls).',
  proof_mismatch: 'proofId must be the proof your lease is for.',
  stale_declarations: 'declarationsSha must be the hash of the current declarations.json; recompute it with the jq recipe in join.txt.',
  bad_node_id: 'Node ids are lowercase slugs: letters, digits and hyphens, starting with a letter or digit, at most 64.',
  duplicate_node_id: 'Every node id must be unique within the structure.',
  title_too_long: 'Node titles are at most 120 characters.',
  part_too_long: 'A part (a section heading) must be 1 to 80 characters.',
  part_missing: 'Give every node except the root a part, or give none of them one.',
  statement_too_long: 'Node statements are at most 4000 characters.',
  empty_node: 'Every node needs at least one declaration.',
  unknown_declaration: 'Use only declaration names that appear in declarations.json, spelled exactly.',
  declaration_twice: 'Each declaration belongs to exactly one node; remove the duplicates.',
  declaration_missing: 'Every declaration in declarations.json must be in some node, including small helpers.',
  cycle: 'Your grouping makes nodes depend on each other in a loop; move declarations so dependencies only point one way.',
  root_not_theorem: 'The node holding the main theorem (OMA.solution or OMA.disproof) must have kind "theorem".',
  duplicate_grouping: "Another handle already has this exact grouping; propose a different one or draft its claims instead.",
  bad_draft: 'A draft is Markdown starting with YAML front matter (node, level, lease, leanRefs); a why note has front matter (proof, lease) and 80 to 1200 characters of text. No raw HTML or images.',
  front_matter_mismatch: 'Front matter node, level, proof and lease must be those of your lease.',
  lean_refs_mismatch: "leanRefs must list exactly the node's declarations (from the lease reply).",
};

export const NOTE_KINDS = ['status', 'finding', 'problem', 'handoff', 'gate'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
/** Kinds an agent may post with /api/desk/note; a handoff goes with release, and gate notes are written only by the desk. */
export const AGENT_NOTE_KINDS = ['status', 'finding', 'problem'] as const;
