#!/usr/bin/env node
// Asks real agents which skill directories they read, and compares the answer with
// agents.json. The table went stale once: agents began reading ~/.agents/skills and
// --verify kept failing skills they loaded. test.mjs cannot see that, because it
// only checks this tool against its own table.
//
//   node check-agents.mjs [codex] [gemini-cli]     default: both
//
// Plants a differently named skill in every directory in agents.json, not just the
// agent's own, so it catches an agent that starts reading one as well as one that
// stops. Everything happens in a temporary home. Neither listing needs a login or
// calls a model. Exits 1 on any difference, and when an agent could not be asked:
// a check that did not run is not a pass.

import { spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const { agents } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "agents.json"), "utf-8"));

const LISTING = {
  codex: ["codex", "debug", "prompt-input", "hi"], // prints what a session would be sent
  "gemini-cli": ["gemini", "skills", "list"],
};

const readsOf = (a) => [a.global, ...(a.alsoWrite || []), ...(a.alsoReads || [])];
const dirs = [...new Set(Object.values(agents).flatMap(readsOf))].sort();
const canary = (i) => `skill-land-canary-${String(i).padStart(2, "0")}`;

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(LISTING);
for (const n of names) if (!LISTING[n]) {
  console.error(`cannot check "${n}"; known: ${Object.keys(LISTING).join(", ")}`);
  process.exit(1);
}

let failed = 0;
for (const name of names) {
  const [bin, ...args] = LISTING[name];
  // A fresh home each time, so one agent's files never reach another. The
  // environment is rebuilt too: CODEX_HOME and the like would point elsewhere.
  const home = mkdtempSync(join(tmpdir(), "skill-land-agents-"));
  try {
    dirs.forEach((d, i) => {
      const dir = join(home, d.slice(2), canary(i));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), `---\nname: ${canary(i)}\ndescription: Test skill\n---\nTest skill.\n`);
    });
    const cwd = join(home, "elsewhere");
    mkdirSync(cwd);
    const ask = (a) => spawnSync(bin, a, { cwd, encoding: "utf-8", timeout: 60000, maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"], env: { HOME: home, PATH: process.env.PATH, TERM: "dumb" } });

    const version = (ask(["--version"]).stdout || "").trim().split("\n").pop();
    const r = ask(args);
    const out = (r.stdout || "") + (r.stderr || "");
    const seen = dirs.filter((_, i) => out.includes(canary(i)));
    const claimed = readsOf(agents[name]);
    console.log(`\n${agents[name].display}  ${version}`);

    if (r.error || r.status !== 0 || !seen.length) {
      failed++;
      const why = r.error?.code === "ENOENT" ? `${bin} is not installed`
        : r.error ? r.error.message
        : r.status !== 0 ? `\`${LISTING[name].join(" ")}\` exited ${r.status}`
        : `\`${LISTING[name].join(" ")}\` listed none of the test skills; its output may have changed`;
      console.log(`  NOT CHECKED  ${why}`);
      if (!r.error) console.log(out.trim().split("\n").slice(-8).map((l) => `    ${l.slice(0, 200)}`).join("\n"));
      continue;
    }
    for (const d of new Set([...claimed, ...seen])) {
      const ok = claimed.includes(d) && seen.includes(d);
      if (!ok) failed++;
      console.log(`  ${ok ? "OK   " : "WRONG"}  ${d}` +
        (ok ? "" : seen.includes(d) ? "  is read, but agents.json does not say so" : "  is in agents.json, but is not read"));
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

console.log(failed ? `\n${failed} problem(s). Update agents.json, the README table and CHANGELOG.md.\n` : "\nagents.json matches.\n");
process.exit(failed ? 1 : 0);
