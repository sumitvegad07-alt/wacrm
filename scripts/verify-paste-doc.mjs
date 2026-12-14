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

// A document carrying TWO migrations, one fenced block each, checked in order.
const MULTI = [
  ["docs/RUN-THIS-SQL-plan-leaks-and-distance.md", [
    "supabase/migrations/20261214160000_expense_type_null_per_km_backfill.sql",
    "supabase/migrations/20261214170000_dsr_travelled_distance.sql",
  ]],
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
// ── Documents carrying more than one block ───────────────────────────────────
//
// The single-block check above takes everything between the FIRST ```sql and
// the LAST ``` , which on a two-block document is both migrations plus the
// prose between them — so it cannot be reused here. Each fenced block is pulled
// out separately and matched to its migration by position.
function sqlBlocks(text) {
  const out = [];
  let i = 0;
  for (;;) {
    const start = text.indexOf("```sql\n", i);
    if (start === -1) break;
    const from = start + "```sql\n".length;
    const end = text.indexOf("\n```", from);
    if (end === -1) break;
    out.push(text.slice(from, end).trim());
    i = end + 4;
  }
  return out;
}

if (args.length !== 2) {
  for (const [doc, migs] of MULTI) {
    const blocks = sqlBlocks(readFileSync(doc, "utf8"));
    if (blocks.length !== migs.length) {
      bad++;
      console.error(`WRONG COUNT   ${doc}: ${blocks.length} sql blocks, ${migs.length} migrations`);
      continue;
    }
    migs.forEach((mig, idx) => {
      const migration = readFileSync(mig, "utf8").trim();
      if (blocks[idx] === migration) {
        console.log(`IDENTICAL     ${doc} [block ${idx + 1}]  (${migration.length} chars)`);
      } else {
        bad++;
        console.error(`DRIFTED       ${doc} [block ${idx + 1}] vs ${mig}`);
        console.error(`  doc block ${blocks[idx].length} chars, migration ${migration.length} chars`);
        const n = Math.min(blocks[idx].length, migration.length);
        let i = 0;
        while (i < n && blocks[idx][i] === migration[i]) i++;
        console.error(`  first difference at character ${i}:`);
        console.error(`    doc: ${JSON.stringify(blocks[idx].slice(i, i + 60))}`);
        console.error(`    mig: ${JSON.stringify(migration.slice(i, i + 60))}`);
      }
    });
  }
}

process.exit(bad === 0 ? 0 : 1);
