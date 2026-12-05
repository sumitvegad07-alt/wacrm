#!/usr/bin/env node
// Prove a RUN-THIS-SQL-*.md document's fenced block is EXACTLY its migration.
//
//   node scripts/verify-paste-doc.mjs docs/RUN-THIS-SQL-x.md supabase/migrations/y.sql
//   node scripts/verify-paste-doc.mjs            # checks every known pair
//
// The founder runs these documents by hand, from the document and not from the
// repo. A document that has drifted from its migration is how a database ends
// up in a state no repo describes - and the drift is invisible, because both
// files look right on their own.
//
// Compared after trimming the ends only. Nothing inside is normalised: a
// changed space inside a string literal is a difference.
import { readFileSync } from "node:fs";

const PAIRS = [
  ["docs/RUN-THIS-SQL-dms-phase-2-delivery.md",
   "supabase/migrations/20261205120000_dispatch_delivery.sql"],
  ["docs/RUN-THIS-SQL-dms-phase-3-order-status.md",
   "supabase/migrations/20261205130000_portal_order_status.sql"],
];

const args = process.argv.slice(2);
const pairs = args.length === 2 ? [[args[0], args[1]]] : PAIRS;

let bad = 0;
for (const [doc, mig] of pairs) {
  const text = readFileSync(doc, "utf8");
  const start = text.indexOf("```sql\n");
  if (start === -1) {
    console.error(`NO SQL BLOCK  ${doc}`);
    bad++;
    continue;
  }
  const body = text.slice(start + "```sql\n".length);
  const end = body.lastIndexOf("```");
  const block = (end === -1 ? body : body.slice(0, end)).trim();
  const migration = readFileSync(mig, "utf8").trim();

  // A block that is a fragment would pass a loose comparison; say the size.
  if (block === migration) {
    console.log(`IDENTICAL     ${doc}  (${block.length} chars)`);
  } else {
    bad++;
    console.error(`DRIFTED       ${doc}`);
    console.error(`  doc block ${block.length} chars, migration ${migration.length} chars`);
    const n = Math.min(block.length, migration.length);
    let i = 0;
    while (i < n && block[i] === migration[i]) i++;
    console.error(`  first difference at character ${i}:`);
    console.error(`    doc: ${JSON.stringify(block.slice(i, i + 60))}`);
    console.error(`    mig: ${JSON.stringify(migration.slice(i, i + 60))}`);
  }
}
process.exit(bad === 0 ? 0 : 1);
