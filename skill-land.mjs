#!/usr/bin/env node
// skill-land — install an agent skill and verify it actually landed.
//
// Exists because installers report success without reading anything back, and
// which directories an agent reads differs per agent and changes over time.
//
// This tool owns the path table and refuses to exit 0 on an unverified install.

import { execFileSync } from "child_process";
import { createHash } from "crypto";
import {
  accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from "fs";
import { homedir, tmpdir } from "os";
import { basename, delimiter, dirname, join, relative, resolve } from "path";
import { createInterface } from "readline";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const { agents: AGENTS } = JSON.parse(readFileSync(join(HERE, "agents.json"), "utf-8"));

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const expand = (p) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
const fmtBytes = (n) => n < 1024 ? `${n} B`
  : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const die = (msg) => { console.error(`\n  error  ${msg}\n`); process.exit(1); };

// Status words in color for a person at a terminal; piped output and tests get
// the plain text, so anything matching on "OK" or "FAIL" is unaffected.
const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const TRUECOLOR = /truecolor|24bit/i.test(process.env.COLORTERM || "");
const paintIf = (code) => (s) => COLOR ? `\x1b[${code}m${s}\x1b[0m` : s;
const emerald = paintIf(TRUECOLOR ? "38;2;89;195;120" : "38;5;78"); // brand emerald #59C378
const red = paintIf(TRUECOLOR ? "38;2;239;83;80" : "38;5;203");
const amber = paintIf(TRUECOLOR ? "38;2;230;170;60" : "38;5;179");
const status = (ok) => ok ? emerald("OK  ") : red("FAIL");
// Paths under the home directory read as ~/..., the way people type them.
const tilde = (p) => p === homedir() || p.startsWith(homedir() + "/") ? "~" + p.slice(homedir().length) : p;

// ---------------------------------------------------------------- source

// Accepts: owner/repo | https://github.com/owner/repo | a GitHub link to a folder
// or SKILL.md inside a repo | raw .md URL | local path
function resolveSource(input) {
  if (existsSync(input)) {
    if (statSync(input).isDirectory()) return { kind: "dir", dir: resolve(input), label: resolve(input) };
    die(`"${input}" is a file\n         pass the folder that contains SKILL.md`);
  }
  // Clearly a path, so never look for it on GitHub.
  if (/^(\.{1,2}(\/|$)|\/|~)/.test(input)) die(`no such folder: ${input}`);

  const gh = input.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^?#]*)/i);
  const [owner, repo, view, ...rest] = gh ? gh[1].split("/").filter(Boolean) : [];
  if (view === "tree" || view === "blob") {
    let parts;
    try { parts = rest.map(decodeURIComponent); } catch { die(`cannot read this GitHub link: ${input}`); }
    if (view === "blob" && parts.pop() !== "SKILL.md")
      die(`this link is to a file that is not a SKILL.md\n         link to the skill's folder, or to its SKILL.md`);
    if (!parts.length || parts.some((p) => p === "." || p === ".." || /[\/\\]/.test(p)))
      die(`cannot read this GitHub link: ${input}`);
    const slug = `${owner}/${repo}`;
    return { kind: "repo", url: `https://github.com/${slug}.git`, label: slug, refAndPath: parts };
  }

  if (/^https?:\/\/.*\.md(\?.*)?$/i.test(input))
    return { kind: "raw", url: input, label: input };

  const slug = (gh ? gh[1] : input).replace(/\/$/, "").replace(/\.git$/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug))
    die(`cannot parse source "${input}"\n         expected owner/repo, a GitHub URL, a raw .md URL, or a local path`);
  return { kind: "repo", url: `https://github.com/${slug}.git`, label: slug };
}

// Runs git or curl for a fetch. A mistyped name is the most likely first mistake,
// so a failure is one plain sentence, never a stack trace. Without
// GIT_TERMINAL_PROMPT=0 git answers a mistyped repo by asking for a GitHub
// username. Saved credentials still work, so private repos do too.
function fetchWith(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } });
  } catch (e) {
    if (e.code === "ENOENT") die(`${bin} is not installed, and it is needed to fetch ${src.label}`);
    const err = String(e.stderr || e.message).trim();
    if (/could not resolve|failed to connect|couldn't connect|timed out|connection (refused|reset)/i.test(err))
      die(`cannot reach the server to fetch ${src.label}\n         check your connection and try again`);
    // Matched on the message: curl exits 22 or 56 for this, depending on the HTTP version.
    const http = src.kind === "raw" && err.match(/returned error: (\d+)/);
    if (http) die(http[1] === "404" ? `nothing found at ${src.label}\n         check the link`
      : `the server refused ${src.label} (HTTP ${http[1]})`);
    if (/not found|could not read username|authentication failed|not appear to be a git repository|does not exist/i.test(err))
      die(`no GitHub repo ${src.label}, or it is private\n         check the spelling; for a private repo, sign git in to GitHub first`);
    die(`cannot fetch ${src.label}\n         ${err.split("\n").pop()}`);
  }
}

// Returns the fetched root, and the folder in it to look for skills in. They
// differ only for a link to a folder: the root stays the whole repo, because a
// skill may link to files elsewhere in its own repo.
function fetchSource(src, tmp) {
  if (src.kind === "dir") return { root: src.dir, within: src.dir };
  if (src.kind === "raw") {
    fetchWith("curl", ["-fsSL", src.url, "-o", join(tmp, "SKILL.md")]);
    return { root: tmp, within: tmp };
  }
  if (!src.refAndPath) {
    fetchWith("git", ["clone", "--depth", "1", "--quiet", src.url, tmp]);
    return { root: tmp, within: tmp };
  }

  // In .../tree/feature/x/skills/pdf nothing marks where the branch name ends,
  // so take the longest one the repo has. A permalink has a full commit id.
  const parts = src.refAndPath;
  let ref = /^[0-9a-f]{40}$/.test(parts[0]) ? parts[0] : null, used = 1;
  if (!ref) {
    const refs = new Set(fetchWith("git", ["ls-remote", "--heads", "--tags", src.url])
      .split("\n").map((l) => l.split("\t")[1]));
    for (used = parts.length; used > 0 && !ref; used--) {
      const name = parts.slice(0, used).join("/");
      ref = [`refs/heads/${name}`, `refs/tags/${name}`].find((r) => refs.has(r)) || null;
      if (ref) break;
    }
    if (!ref) die(`no branch or tag "${parts[0]}" in ${src.label}`);
  }
  fetchWith("git", ["init", "--quiet", tmp]);
  fetchWith("git", ["-C", tmp, "fetch", "--depth", "1", "--quiet", src.url, ref]);
  fetchWith("git", ["-C", tmp, "checkout", "--quiet", "FETCH_HEAD"]);

  const path = parts.slice(used).join("/");
  const within = join(tmp, path);
  let real = "";
  try { real = realpathSync(within); } catch { /* reported below */ }
  const rootReal = realpathSync(tmp);
  if ((real !== rootReal && !real.startsWith(rootReal + "/")) || !statSync(real).isDirectory())
    die(`no folder "${path}" in ${src.label} at ${parts.slice(0, used).join("/")}`);
  if (path) src.label += `/${path}`;
  return { root: tmp, within };
}

// ---------------------------------------------------------------- discovery

// Only skip things that are never a skill anywhere. Project-specific folder
// names must not be hardcoded here: a repo whose skill lives in assets/ is
// perfectly legal, and skipping it produced a false "no SKILL.md found".
const NEVER_SKILLS = new Set([".git", "node_modules", ".venv", "__pycache__"]);
const MAX_DEPTH = 10;

function findSkills(root) {
  const hits = [];
  const seen = new Set();
  (function walk(dir, depth) {
    if (depth > MAX_DEPTH) return;
    let real;
    try { real = statSync(dir).ino + ":" + statSync(dir).dev; } catch { return; }
    if (seen.has(real)) return; // symlink loop guard
    seen.add(real);
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory() && !NEVER_SKILLS.has(e.name)) { walk(p, depth + 1); continue; }
      // isFile() is false for symlinks, and the skills CLI symlinks by default,
      // so a symlinked SKILL.md must still count. Dedupe by real path below.
      if (e.name !== "SKILL.md") continue;
      if (e.isFile() || e.isSymbolicLink()) hits.push(p);
    }
  })(root, 0);

  // A repo may symlink its own skill (e.g. .claude/skills → skillmama/). Those
  // are the same skill, not two, so collapse by resolved target.
  const byReal = new Map();
  for (const p of hits) {
    let key; try { key = realpathSync(p); } catch { key = p; }
    const prev = byReal.get(key);
    if (!prev || p.split("/").length < prev.split("/").length) byReal.set(key, p);
  }
  return [...byReal.values()].sort(
    (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

// Never silently pick one skill out of many. A repo with 78 skills must not
// install an arbitrary one and report success.
function selectSkill(root, wanted) {
  // A link straight to a skill's folder already picked it, whatever is nested inside.
  if (src.refAndPath && !wanted && existsSync(join(root, "SKILL.md"))) return join(root, "SKILL.md");
  const hits = findSkills(root);
  if (!hits.length)
    die(`no SKILL.md found in ${tilde(src.label)}\n         searched ${MAX_DEPTH} levels deep`);

  const named = hits.map((p) => ({
    path: p,
    name: parseFrontmatter(readFileSync(p, "utf-8")).name || basename(dirname(p)),
  }));

  if (wanted) {
    const w = wanted.toLowerCase();
    const match = named.filter((n) => n.name.toLowerCase() === w);
    if (!match.length)
      die(`no skill named "${wanted}" in ${tilde(src.label)}\n         available: ${named.map((n) => n.name).join(", ")}`);
    if (match.length > 1)
      die(`"${wanted}" is ambiguous, ${match.length} matches:\n         ${match.map((m) => m.path.replace(root, ".")).join("\n         ")}`);
    return match[0].path;
  }

  if (named.length > 1) {
    const shown = named.slice(0, 15).map((n) => `           ${n.name.padEnd(28)} ${n.path.replace(root, ".")}`);
    die(
      `${named.length} skills found in ${tilde(src.label)}; refusing to guess.\n` +
      `         Pick one with --skill <name>, or --all for every one of them:\n` +
      shown.join("\n") +
      (named.length > 15 ? `\n           ... and ${named.length - 15} more` : "")
    );
  }
  return named[0].path;
}

// --all is the third arm of the same decision: refuse, pick one, or take them
// all. Deliberately never the default — silently installing 78 skills because
// a source happened to contain them is the failure selectSkill() exists to
// prevent, and --all is the user saying they meant it.
function selectAll(root) {
  const hits = findSkills(root);
  if (!hits.length)
    die(`no SKILL.md found in ${tilde(src.label)}\n         searched ${MAX_DEPTH} levels deep`);
  return hits;
}

// A skill is a directory, not a file. impeccable ships 148 files; copying only
// SKILL.md yields a skill whose every `node .../scripts/context.mjs` reference
// dangles — and 1.2.0 called that "verified", which is precisely the failure
// this tool exists to catch. Walk the whole skill directory instead.
//
// Returns paths relative to the skill root, SKILL.md first so it is written and
// reported before anything that references it.
function collectSkillFiles(skillDir, skillFile) {
  const out = [];
  (function walk(dir, depth) {
    if (depth > MAX_DEPTH) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (!NEVER_SKILLS.has(e.name)) walk(abs, depth + 1);
        continue;
      }
      if (!e.isFile() && !e.isSymbolicLink()) continue;
      out.push(relative(skillDir, abs));
    }
  })(skillDir, 0);
  return out.sort((a, b) =>
    (a === skillFile ? -1 : b === skillFile ? 1 : 0) || a.localeCompare(b));
}

// CRLF is normalised first: a SKILL.md saved on Windows otherwise has no
// frontmatter at all, and its skill was installed under a placeholder name.
// YAML quotes are stripped, so `name: "foo"` is foo, not "foo" (-foo- on disk).
function parseFrontmatter(text) {
  const m = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) fm[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return fm;
}

// The directory name a skill installs under. Without a frontmatter name this
// used to be the literal "skill" for every one, so --all wrote several skills
// into one directory, each over the last, and reported all of them OK. Fall
// back to the folder the skill lives in, which is what it is called on disk.
function skillNameOf(skillPath, root) {
  const fm = parseFrontmatter(readFileSync(skillPath, "utf-8"));
  const dir = dirname(skillPath);
  // At the source root the folder is a temp clone; use what the source is called.
  const folder = dir !== root ? basename(dir)
    : src.kind === "repo" ? src.label.split("/")[1]
    : src.kind === "dir" ? basename(src.dir) : "";
  const name = (fm.name || folder || "skill").toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "");
  return name || "skill";
}

// ---------------------------------------------------------------- security

// A skill is instructions an agent executes with full permissions, so the one
// check worth always running is showing what is actually in the file.
//
// This is disclosure, not a verdict: it counts and quotes, it never scores.
// That distinction is the point. A built-in pattern-matcher that printed
// "SAFE" would be worse than nothing, and we measured why: SkillSpector's
// static mode calls 44% of known-good skills DO_NOT_INSTALL. Counting is
// honest at any false-positive rate because it makes no claim.
//
// SkillSpector, when installed, does the judging. This does the showing, and
// it has no dependencies so it runs for everyone.
// Each entry reduces its matches to a short, stable label (the binary, the
// host) rather than quoting raw text, so the output stays readable and does
// not leak half-sentences from prose that happens to contain a keyword.
const DISCLOSE = [
  {
    label: "shell commands",
    re: /\b(sudo|rm|mv|cp|chmod|chown|curl|wget|git|npm|npx|pip|uv|docker|kubectl|ssh|scp|eval|bash|sh)\s+(?:-{1,2}[\w-]+|[\w./~$@-]+)/g,
    key: (m) => m[1],
  },
  {
    label: "network hosts",
    re: /https?:\/\/([^\s/"'`)>\]]+)/g,
    key: (m) => m[1],
  },
  {
    label: "credential refs",
    re: /(~\/\.ssh|~\/\.aws|\.env(?:\.[a-z]+)?|id_rsa|[A-Z][A-Z_]*(?:API_KEY|SECRET|TOKEN|PASSWORD)[A-Z_]*)/g,
    key: (m) => m[1],
  },
  {
    label: "destructive commands",
    re: /(rm\s+-[rf]{1,2}|git\s+push\s+--force|push\s+-f\b|DROP\s+(?:TABLE|DATABASE)|TRUNCATE)/gi,
    key: (m) => m[1].replace(/\s+/g, " ").toLowerCase(),
  },
];

function disclose(text) {
  const out = [];
  for (const { label, re, key } of DISCLOSE) {
    const keys = [...text.matchAll(re)].map(key).filter(Boolean);
    if (!keys.length) continue;
    // Rank by frequency so the most-used thing is what you see first.
    const freq = new Map();
    for (const k of keys) freq.set(k, (freq.get(k) || 0) + 1);
    const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    out.push({ label, count: keys.length, distinct: top.length, sample: top.slice(0, 4) });
  }
  return out;
}

// Skills run with full agent permissions, and this tool writes a file fetched
// from a URL into a directory an agent auto-loads. So scan before writing.
//
// Delegates to NVIDIA/SkillSpector rather than reimplementing its pattern set.
// Exit codes per its docs: 0 = SAFE or CAUTION, 1 = DO_NOT_INSTALL, 2 = error.
//
// Borrowed from SKILLmama's own Phase 3.5 lesson: never let a check that did
// not run read as a check that passed. When the scanner is absent we say so
// loudly and mark the install unscanned, rather than silently continuing.
// --no-llm is not optional. Without it SkillSpector needs an LLM provider and
// exits 2 with no credentials, which would silently degrade this gate to a
// no-op for anyone without an API key.
function securityScan(skillPath) {
  let out = "", code = 0;
  try {
    out = execFileSync("skillspector",
      ["scan", skillPath, "--no-llm", "--format", "json"],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    if (e.code === "ENOENT") return { status: "unavailable" };
    code = typeof e.status === "number" ? e.status : 2;
    out = e.stdout || "";
  }

  let ra = null, issues = [];
  try {
    const j = JSON.parse(out);
    ra = j.risk_assessment || null;          // { score, severity, recommendation }
    issues = Array.isArray(j.issues) ? j.issues : [];
  } catch { /* fall through */ }

  if (!ra) return { status: "error", detail: `skillspector exited ${code}, no parsable report` };

  // A repo can ship .skillspector-baseline.yaml to suppress findings. We scan
  // WITHOUT it deliberately: honouring a baseline that travels with untrusted
  // code would let a malicious skill silence its own detections. Instead the
  // baseline is surfaced as a fact about the skill, which is itself a signal.
  let baseline = null;
  for (const dir of [dirname(skillPath), join(dirname(skillPath), "..")]) {
    const b = join(dir, ".skillspector-baseline.yaml");
    if (existsSync(b)) {
      const n = (readFileSync(b, "utf-8").match(/^\s*-\s*hash:/gm) || []).length;
      baseline = { path: b, count: n };
      break;
    }
  }

  // Findings are reported, never used to block by default. Measured on this
  // machine 2026-08-08: 8 of 18 known-good installed skills scored
  // DO_NOT_INSTALL (44%), and SKILLmama's own SKILL.md scored 100/CRITICAL
  // because its Phase 3.7 DISCARD rules literally contain the phrase
  // "instructions to bypass safety checks". A gate that blocks half of all
  // legitimate skills is worse than no gate: people learn to pass --force.
  const top = [...issues]
    .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))
    .slice(0, 3)
    .map((i) => `${i.id} ${i.severity} ${i.location?.file || "?"}:${i.location?.start_line ?? "?"}`);

  return {
    status: ra.recommendation === "DO_NOT_INSTALL" ? "flagged"
          : ra.recommendation === "CAUTION" ? "caution" : "pass",
    detail: `${ra.recommendation}, ${ra.severity}, score ${ra.score}, ${issues.length} issue(s)`,
    top, baseline,
  };
}

// ---------------------------------------------------------------- verify

// An install is not done until read-back confirms it. This is the whole point.
// Called once per file in the skill; `expected.name` is set only for SKILL.md.
function verify(target, expected) {
  const checks = [];
  const ok = (name, pass, detail) => { checks.push({ name, pass, detail }); return pass; };

  if (!ok("file exists", existsSync(target), target)) return checks;

  // Compare the raw bytes by hash. An earlier version compared
  // readFileSync(...,"utf-8").length, which is UTF-16 code units, not bytes:
  // it read 25266 for a 25546-byte file and would pass two different files
  // that happened to share a character count.
  const raw = readFileSync(target);
  // Empty only fails when the source was not empty. A skill may ship an empty
  // file on purpose (scripts/__init__.py in anthropics/skills), and calling
  // that a failed install blocked every skill that has one.
  ok("non-empty", raw.length > 0 || expected.bytes === 0, `${raw.length} bytes`);
  const gotHash = sha256(raw);
  ok("content matches source", gotHash === expected.hash,
     `${raw.length} bytes sha ${gotHash.slice(0, 12)} vs ${expected.bytes} bytes sha ${expected.hash.slice(0, 12)}`);

  const fm = parseFrontmatter(raw.toString("utf-8"));
  if (expected.name) {
    ok("frontmatter name matches", fm.name === expected.name,
       `found ${fm.name ? `"${fm.name}"` : "none"}, expected "${expected.name}"`);
  } else {
    ok("parses", true, "no frontmatter in source, skipped name check");
  }
  return checks;
}

// Reading back the source's files cannot see a file the source no longer has:
// reinstalling copies over the top and never deletes, so a script dropped from a
// skill stays on disk and the install still reads as verified.
//
// A warning, not a failure, and never a delete: an installed directory can hold
// files a person or the agent added, and nothing here can tell those from stale
// ones. A raw .md source knows only SKILL.md, so it cannot judge the rest at all.
function findLeftovers(destDir, files) {
  if (src.kind === "raw") return [];
  const known = new Set(files.map((f) => f.rel));
  return collectSkillFiles(destDir, "SKILL.md").filter((rel) => !known.has(rel));
}

// Names the files as well as the count: a warning you have to re-run to act on
// is not much of a warning.
function leftoverLine(destDir, extras) {
  const more = extras.length > 3 ? ` +${extras.length - 3} more` : "";
  return `${tilde(destDir)}  ${extras.length} leftover file${extras.length === 1 ? "" : "s"} not in the source: ${extras.slice(0, 3).join(", ")}${more}`;
}

// ---------------------------------------------------------------- per skill

// One skill, every target path: scan, disclose, write, read back. Factored out
// of main so --all is a loop over it rather than a second code path — the
// single-skill output is unchanged, byte for byte.
//
// Returns what the caller needs to summarise: how many targets failed
// verification, and whether --strict refused this one.
function runSkill(skillPath, root, quiet) {
  let skillFailed = 0;
  let skillSkipped = false;
  const body = readFileSync(skillPath, "utf-8");
  const fm = parseFrontmatter(body);
  const skillName = skillNameOf(skillPath, root);
  const rawBody = readFileSync(skillPath);

  // The skill is the directory SKILL.md sits in. `name` is set only on SKILL.md
  // so the frontmatter check does not run against scripts and reference docs.
  const skillDir = dirname(skillPath);
  const skillFile = basename(skillPath);
  const allRels = collectSkillFiles(skillDir, skillFile);

  // Symlinks are copied as their contents (see copyFileSync below), so a link must
  // resolve inside the source. Copying the link itself left it pointing into the
  // temp clone, deleted on exit, after it had already read back as verified. And
  // a link out of the source, say to ~/.ssh/id_rsa, would place that file where
  // an agent auto-loads it, whether copied as a link or as bytes. Refuse that
  // for cloned repos, which are untrusted. A local path is the user's own disk,
  // and links out of it are normal (the skills CLI installs by symlink), so
  // there a link only has to reach a real file.
  const rootReal = realpathSync(root);
  const confine = src.kind === "repo";
  const badLinks = allRels.filter((rel) => {
    try {
      const real = realpathSync(join(skillDir, rel));
      const inside = real === rootReal || real.startsWith(rootReal + "/");
      return (confine && !inside) || !statSync(real).isFile();
    } catch { return true; } // dangling
  });
  if (badLinks.length) {
    const shown = badLinks.slice(0, 5).join(", ") + (badLinks.length > 5 ? ` +${badLinks.length - 5} more` : "");
    const why = confine ? "points outside the repo, at a directory, or nowhere" : "points at a directory or nowhere";
    if (quiet) console.log(`  ${skillName.slice(0, 28).padEnd(30)}${red("FAIL")}  symlink ${why}: ${shown}`);
    else console.error(`\n  error  ${skillName}: symlink ${why}\n         ${shown}\n         Nothing was written for this skill.\n`);
    return { name: skillName, fmName: fm.name, failed: 1, skipped: false, leftovers: 0 };
  }

  const files = allRels.map((rel) => {
    const raw = readFileSync(join(skillDir, rel));
    return { rel, bytes: raw.length, hash: sha256(raw),
             name: rel === skillFile ? fm.name : undefined };
  });
  const totalBytes = files.reduce((n, f) => n + f.bytes, 0);

  // Scan before any write. A blocked skill must never reach disk.
  const scan = (skipSecurity || verifyOnly) ? { status: "skipped" } : securityScan(skillPath);
  const contents = disclose(rawBody.toString("utf-8"));
  const findings = (scan.top || []).length
    ? "\n" + scan.top.map((t) => `           ${t}`).join("\n") : "";
  // Reported, never applied. See securityScan().
  const baselineNote = scan.baseline
    ? `\n           NOTE this repo ships a baseline suppressing ${scan.baseline.count} finding(s).`
    + `\n                Scanned WITHOUT it: a baseline from an untrusted repo can hide real findings.`
    : "";
  const SCAN_LINE = {
    pass:        () => `  security SAFE  ${verbose ? scan.detail : "by SkillSpector"}${baselineNote}`,
    caution:     () => `  security CAUTION  ${scan.detail}${findings}${baselineNote}`,
    flagged:     () => `  security FLAGGED  ${scan.detail}${findings}\n           SkillSpector flags ~44% of known-good skills; review, don't just trust it.\n           --strict to refuse installing flagged skills.${baselineNote}`,
    error:       () => `  security ERROR  ${scan.detail}  — treated as NOT scanned`,
    unavailable: () => `  security NOT SCANNED  ` + (verbose
      ? `skillspector not on PATH\n           uv tool install git+https://github.com/NVIDIA/skillspector.git`
      : `the optional scanner is not installed`),
    skipped:     () => `  security NOT SCANNED  --skip-security given`,
  };

  if (quiet) {
    process.stdout.write(`  ${(fm.name || skillName).slice(0, 28).padEnd(30)}`);
  } else if (!verbose) {
    console.log(`\n  skill    ${fm.name || skillName}  from ${tilde(src.label)}  (${files.length} file${files.length === 1 ? "" : "s"}, ${fmtBytes(totalBytes)})`);
  } else {
  console.log(`\n  source   ${tilde(src.label)}`);
  console.log(`  skill    ${fm.name || "(no frontmatter name)"}  [${files.length} file${files.length === 1 ? "" : "s"}, ${fmtBytes(totalBytes)}, SKILL.md sha ${files[0].hash.slice(0,12)}]`);
  console.log(`  from     ${skillPath.replace(root, ".")}`);
  }
  if (!verifyOnly && !quiet) {
    // Always shown, with or without a scanner. Counts and quotes only. One line
    // by default, naming only what is worth stopping for.
    if (contents.length && !verbose) {
      const named = new Set(["credential refs", "destructive commands"]);
      console.log("  contains " + contents.map((c) => {
        const names = c.sample.slice(0, 2).join(", ") + (c.distinct > 2 ? `, +${c.distinct - 2} more` : "");
        return `${c.count} ${c.count === 1 ? c.label.slice(0, -1) : c.label}${named.has(c.label) ? ` (${names})` : ""}`;
      }).join(", "));
      console.log("           --verbose lists them all");
    } else if (contents.length) {
      console.log("  contains");
      for (const c of contents) {
        const more = c.distinct > c.sample.length ? `, +${c.distinct - c.sample.length} more` : "";
        console.log(`    ${String(c.count).padStart(3)}  ${c.label.padEnd(21)} ${c.sample.join(", ")}${more}`.slice(0, 100));
      }
    } else {
      console.log("  contains  no shell commands, network calls or credential references");
    }
    console.log(SCAN_LINE[scan.status]());
  }
  if (!quiet) console.log("");

  // Refuse to write a skill the scanner flagged. --force is an explicit,
  // logged override, never a silent one.
  if (!verifyOnly && strict && scan.status === "flagged") {
    if (!quiet)
      console.error(`\n  error  --strict: SkillSpector reports ${scan.detail}\n         Review the findings above. Drop --strict to install anyway.\n`);
    else console.log(`SKIP  --strict: ${scan.detail}`);
    // One flagged skill must not block the clean ones, but the run still fails.
    return { name: skillName, failed: 0, skipped: true };
  }

  const bad = [];
  const baseSummaries = [];
  let targetCount = 0;

  for (const agent of targets) {
    const a = AGENTS[agent];
    const bases = isProject
      ? [resolve(a.project)]
      : [a.global, ...(a.alsoWrite || [])].map(expand);
    // Read by the agent but never written by an install, only checked.
    const readOnlyBases = isProject || dryRun ? [] : (a.alsoReads || []).map(expand);

    if (!quiet) console.log(`  ${a.display}`);

    const baseResults = [];

    for (const base of [...bases, ...readOnlyBases]) {
      const readOnly = verifyOnly || readOnlyBases.includes(base);
      const destDir = join(base, skillName);

      targetCount++;
      if (dryRun) {
        if (quiet) continue;
        console.log(`    would write  ${tilde(destDir)}  (${files.length} file${files.length === 1 ? "" : "s"}, ${fmtBytes(totalBytes)})`);
        continue;
      }

      // Every file in the skill, each read back. A skill whose SKILL.md landed
      // but whose scripts/ did not is broken, and must not report verified.
      const badFiles = [];
      for (const f of files) {
        const target = join(destDir, f.rel);

        // A write that throws is a failed install, not a crash. Report it the
        // same way as a failed read-back so one exit path covers both.
        let writeErr = null;
        if (!readOnly) {
          try {
            mkdirSync(dirname(target), { recursive: true });
            // copyFileSync follows links: install the bytes, never a link back into the
            // source. Links were checked above to stay inside it.
            copyFileSync(join(skillDir, f.rel), target);
          } catch (e) {
            writeErr = `${e.code || "error"}: ${e.message.split("\n")[0]}`;
          }
        }

        const checks = writeErr
          ? [{ name: "write", pass: false, detail: writeErr }]
          : verify(target, f);
        if (!checks.every((c) => c.pass)) badFiles.push({ target, rel: f.rel, checks });
      }

      const absent = badFiles.length === files.length
        && badFiles.every((b) => b.checks.some((c) => c.name === "file exists" && !c.pass));
      const extras = verifyOnly ? findLeftovers(destDir, files) : [];
      baseResults.push({ destDir, readOnly, badFiles, passed: badFiles.length === 0, absent, extras });
    }

    if (!dryRun) {
      // Verifying needs one complete copy, not one per directory: a directory with
      // no copy is fine. A copy that differs is not. The agent reads it too and may
      // load it instead (Gemini CLI prefers ~/.agents/skills over its own directory),
      // so a good copy elsewhere does not make it an install. Installing also
      // demands every directory it just wrote.
      const conflicts = baseResults.filter((r) => r.readOnly && !r.passed && !r.absent);
      const agentPassed = !conflicts.length && (verifyOnly
        ? baseResults.some((r) => r.passed)
        : baseResults.every((r) => r.passed || r.readOnly));
      if (!agentPassed) {
        skillFailed++;
        for (const r of baseResults) for (const b of r.badFiles) bad.push(b);
      }
      // Once a good copy is found, a directory that simply has none is not a
      // problem to report. An install only mentions a directory it did not write
      // when the copy there conflicts.
      const found = baseResults.some((r) => r.passed);
      const shown = baseResults.filter((r) => verifyOnly
        ? !(found && r.absent && !r.extras.length)
        : !r.readOnly || conflicts.includes(r));
      const conflictNote = found && conflicts.length
        ? `${a.display} also reads the differing copy and may load it instead; update or remove it` : "";
      baseSummaries.push(...shown.map((r) => ({ ...r, n: files.length - r.badFiles.length,
        note: conflicts.includes(r) ? conflictNote : "" })));

      if (!quiet) {
        for (const r of shown) {
          const n = files.length - r.badFiles.length;
          const warnLeftovers = () => {
            if (r.extras.length) console.log(`    ${amber("WARN")}  ${leftoverLine(r.destDir, r.extras)}`);
          };
          // Nothing present at all is one fact, not N failures. Listing every
          // absent file buries the directories that are partially installed,
          // which are the ones worth looking at.
          if (r.absent) {
            console.log(`    ${red("FAIL")}  ${tilde(r.destDir)}  not installed${verifyOnly ? "  (verify only)" : ""}`);
            warnLeftovers();
            continue;
          }
          console.log(`    ${status(r.passed)}  ${tilde(r.destDir)}  ${n}/${files.length} file${files.length === 1 ? "" : "s"}${verifyOnly ? "  (verify only)" : ""}`);
          for (const b of r.badFiles.slice(0, 10)) {
            console.log(`            x ${b.rel}`);
            for (const c of b.checks) if (!c.pass) console.log(`              ${c.name}: ${c.detail}`);
          }
          if (r.badFiles.length > 10) console.log(`            ... and ${r.badFiles.length - 10} more file(s)`);
          warnLeftovers();
        }
        if (conflictNote) console.log(`    note  ${conflictNote}`);
      }
    }

    if (quiet) continue;
    if (!dryRun && a.restart) console.log(`    note  restart ${a.display} fully; skills load at startup`);
    console.log();
  }

  // One line per skill: the counts, then every failing path underneath it. A
  // summary that hid which path failed would need a second run to be actionable.
  if (quiet) {
    const nf = `${files.length} file${files.length === 1 ? "" : "s"}`;
    if (dryRun) console.log(`--    ${targetCount} target${targetCount === 1 ? "" : "s"}, ${nf} (dry run)`);
    else console.log(`${status(!skillFailed)}  ${nf}`);
    // Per directory, not per file. Flattening 3 paths x 148 files into one list
    // buries the only thing that is actionable: which directory is wrong, and how.
    for (const b of baseSummaries.filter((x) => !x.passed)) {
      console.log(`        x ${tilde(b.destDir)}  ${b.absent ? "not installed" : `${b.n}/${files.length} files`}`);
      if (b.note) console.log(`          ${b.note}`);
    }
    for (const b of baseSummaries.filter((x) => x.extras.length)) {
      console.log(`        ! ${leftoverLine(b.destDir, b.extras)}`);
    }
  }
  const leftovers = baseSummaries.reduce((n, b) => n + b.extras.length, 0);
  return { name: skillName, fmName: fm.name, failed: skillFailed, skipped: skillSkipped, leftovers };
}

// ---------------------------------------------------------------- discover

// --verify proves the bytes are on disk. It cannot prove the agent loads them:
// the agent may need a restart, reject the frontmatter, or read the directory
// only in some workspaces. --discover asks a fresh, non-interactive session what
// skills it sees. Run from a neutral cwd so a project-local skills directory
// cannot make a missing global install look found.
//
// Only agents with a `discover` entry in agents.json were checked this way, and
// each was tested with a planted canary. The rest report "not checked" rather
// than pass: an unknown is not a success.
const hasName = (out, name) =>
  new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`, "m").test(out);

function discover(agent, names) {
  const a = AGENTS[agent];
  console.log(`  ${a.display}`);
  if (!a.discover) {
    console.log(`    NOT CHECKED  no known non-interactive skill listing for ${a.display}\n`);
    return 0;
  }
  const [bin, ...args] = a.discover.cmd;
  const cwd = mkdtempSync(join(tmpdir(), "skill-land-discover-"));
  let out;
  try {
    out = execFileSync(bin, args, { cwd, encoding: "utf-8", timeout: 180000,
                                    stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const why = e.code === "ENOENT" ? `${bin} not on PATH` : (e.message.split("\n")[0]);
    console.log(`    NOT CHECKED  ${why}\n`);
    return 0;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  let missing = 0;
  for (const n of names) {
    const found = hasName(out, n);
    // Listed but switched off is not loaded. Gemini CLI prints `name [Disabled]`.
    const disabled = found && new RegExp(`(^|\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\[Disabled\\]`, "m").test(out);
    const ok = found && !disabled;
    if (!ok) missing++;
    console.log(`    ${status(ok)}  ${n}  ${disabled ? "listed but disabled" : found ? "listed" : "not in the skill list of a fresh session"}`);
  }
  if (!a.discover.deterministic)
    console.log(`    note  ${a.display} has no plain skill listing; this asks the model, so treat a FAIL as a lead, not proof`);
  if (missing && a.restart) console.log(`    note  restart ${a.display} fully; skills load at startup`);
  console.log();
  return missing;
}

// ---------------------------------------------------------------- which agent

// Agents that look installed here: a command on PATH, or a config directory with
// something in it besides `skills`, which an install by this tool would create.
// Only ever used to offer choices, so a leftover directory costs one extra line.
function detectAgents() {
  const onPath = (bin) => (process.env.PATH || "").split(delimiter).some((d) => {
    try { accessSync(join(d, bin), constants.X_OK); return statSync(join(d, bin)).isFile(); } catch { return false; }
  });
  const inUse = (dir) => {
    try { return readdirSync(expand(dir)).some((n) => n !== "skills" && n !== ".DS_Store"); } catch { return false; }
  };
  return Object.keys(AGENTS).filter((k) => {
    const d = AGENTS[k].detect;
    return d && (d.bin.some(onPath) || (d.dir && inUse(d.dir)));
  });
}

// Asks rather than installing to everything found: writing instructions into an
// agent nobody named is a surprise. Only for a person at a terminal; a script
// gets an error, so a run never waits for an answer or depends on the machine.
async function askAgents(found, question) {
  console.log(`\n  ${question}\n`);
  found.forEach((k, i) => console.log(`    ${i + 1}  ${AGENTS[k].display}`));
  console.log(`\n  Not listed? Add --for <agent>; see skill-land --list\n`);
  const how = found.length === 1 ? "Enter for 1" : 'Number, several like 1,2, or "all"';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-C or Ctrl-D: closing without an answer means no.
  let answered = false;
  rl.on("close", () => { if (!answered) { console.log("\n\n  Cancelled. Nothing was changed.\n"); process.exit(1); } });
  for (;;) {
    const line = (await new Promise((done) => rl.question(`  ${how}: `, done))).trim().toLowerCase();
    const picks = line === "all" ? found.map((_, i) => i + 1)
      : !line && found.length === 1 ? [1]
      : line.split(/[\s,]+/).filter(Boolean).map(Number);
    if (picks.length && picks.every((n) => Number.isInteger(n) && n >= 1 && n <= found.length)) {
      answered = true;
      rl.close();
      const chosen = [...new Set(picks)].map((n) => found[n - 1]);
      console.log(`\n  To skip this question: --for ${chosen.join(",")}`);
      return chosen;
    }
    console.log(`  Please answer with ${found.length === 1 ? "1" : `numbers from 1 to ${found.length}, or "all"`}.`);
  }
}

// ---------------------------------------------------------------- overview

// Plain `skill-land`: which skills are in the folders each agent reads, and where
// one agent can reach two copies that differ. Reads folders only, so it is instant
// and changes nothing. It does not prove an agent loaded a skill (--discover asks),
// and it cannot say which copy is current without knowing the source.
const list = (xs) => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

function skillsIn(base, byFolder) {
  let entries;
  try { entries = readdirSync(expand(base)); } catch { return []; }
  return entries.filter((n) => !n.startsWith(".")).flatMap((n) => {
    const dir = join(expand(base), n);
    try {
      const fm = parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf-8"));
      const name = (!byFolder && fm.name) || n;
      return [{ name, key: name.toLowerCase(), dir, real: realpathSync(dir) }];
    } catch { return []; } // no SKILL.md, or a dangling link: not a skill an agent can load
  });
}

// One hash for a whole skill. Finder's .DS_Store is not part of it.
const fingerprints = new Map();
function fingerprint(real) {
  if (!fingerprints.has(real)) {
    const rels = collectSkillFiles(real, "SKILL.md").filter((rel) => basename(rel) !== ".DS_Store");
    const parts = rels.map((rel) => {
      try { return `${rel}\0${sha256(readFileSync(join(real, rel)))}`; } catch { return `${rel}\0unreadable`; }
    });
    fingerprints.set(real, { hash: sha256(parts.join("\n")), files: rels.length });
  }
  return fingerprints.get(real);
}

// Copies grouped by content, largest first. More than one group means they differ.
function versionsOf(copies) {
  const byHash = new Map();
  for (const c of new Map(copies.map((c) => [c.dir, c])).values()) {
    const { hash, files } = fingerprint(c.real);
    if (!byHash.has(hash)) byHash.set(hash, { files, dirs: [] });
    byHash.get(hash).dirs.push(tilde(c.dir));
  }
  return [...byHash.values()].sort((a, b) => b.files - a.files);
}

function overview(found, verbose) {
  const width = Math.min(process.stdout.columns || 80, 100) - 6;
  const everywhere = new Map(); // skill -> every copy any agent here can reach
  const conflicts = new Map();  // skill -> the agents that reach differing copies, and those copies

  console.log("\n  Skills in the folders your agents read\n");
  for (const k of found) {
    const a = AGENTS[k];
    const byKey = new Map();
    for (const base of [a.global, ...(a.alsoWrite || []), ...(a.alsoReads || [])])
      for (const s of skillsIn(base, a.namedBy === "folder")) {
        byKey.set(s.key, [...(byKey.get(s.key) || []), s]);
        everywhere.set(s.key, [...(everywhere.get(s.key) || []), s]);
      }
    const keys = [...byKey.keys()].sort();
    console.log(`  ${a.display.padEnd(16)} ${keys.length ? `${keys.length} skill${keys.length === 1 ? "" : "s"}` : "none"}`);
    if (verbose) {
      for (const key of keys) for (const s of byKey.get(key)) console.log(`      ${s.name.padEnd(28)} ${tilde(s.dir)}`);
    } else if (keys.length) {
      // Two lines of names, then a count: seven agents sharing a folder of forty
      // skills would otherwise push the conflicts off the screen.
      const lines = [""];
      let shown = 0;
      for (const key of keys) {
        const word = byKey.get(key)[0].name + (shown === keys.length - 1 ? "" : ", ");
        if (lines.at(-1) && (lines.at(-1) + word).trimEnd().length > width - (lines.length === 2 ? 10 : 0)) {
          if (lines.length === 2) break;
          lines.push("");
        }
        lines[lines.length - 1] += word;
        shown++;
      }
      if (shown < keys.length) lines[lines.length - 1] += `+${keys.length - shown} more`;
      for (const l of lines) console.log(`      ${l.trimEnd()}`);
    }
    for (const key of keys) {
      if (versionsOf(byKey.get(key)).length < 2) continue;
      if (!conflicts.has(key)) conflicts.set(key, { name: byKey.get(key)[0].name, copies: [], agents: [] });
      conflicts.get(key).copies.push(...byKey.get(key));
      conflicts.get(key).agents.push(a.display);
    }
  }
  console.log();

  // The same letter means identical copies.
  const showVersions = (versions) => {
    for (const [i, v] of versions.entries()) for (const d of v.dirs)
      console.log(`          ${String.fromCharCode(65 + i % 26)}  ${`${v.files} file${v.files === 1 ? "" : "s"}`.padEnd(10)} ${d}`);
  };
  for (const c of conflicts.values()) {
    console.log(`  ${amber("WARN")}  ${c.name}: ${versionsOf(c.copies).length} different versions`);
    showVersions(versionsOf(c.copies));
    console.log(`        ${list(c.agents)} ${c.agents.length === 1 ? "reads" : "each read"} more than one of these and may load either.`);
    // The skills CLI rewrites paths and command names per agent, for one.
    console.log("        Compare them before removing any: some installers adapt a skill to each agent.\n");
  }

  // Not a conflict: each agent reaches one version, but not the same one.
  const uneven = [...everywhere].filter(([key]) => !conflicts.has(key))
    .map(([, copies]) => ({ name: copies[0].name, versions: versionsOf(copies) })).filter((u) => u.versions.length > 1);
  if (uneven.length) {
    console.log(`  note  not the same version in every agent: ${uneven.map((u) => u.name).join(", ")}`);
    if (verbose) for (const u of uneven) { console.log(`        ${u.name}`); showVersions(u.versions); }
    console.log();
  }
  if (!conflicts.size) console.log(`  ${emerald("✓")} no conflicting copies\n`);
  if (!verbose) console.log("  Every skill and its folder: skill-land --verbose");
  console.log("  Skills from plugins or projects are not listed.");
}

// ---------------------------------------------------------------- first run

// Shown once per machine, only to a person at a terminal: piped output, CI logs
// and the test harness never see it. The marker lives beside nothing else we
// write, and failing to write it never fails an install.
// Capitals drawn as scanlines: each "▀" is a bar with a dark gap under it.
const WORDMARK = [
  "▀▀▀▀▀▀▀ ▀▀   ▀▀ ▀▀ ▀▀      ▀▀             ▀▀       ▀▀▀▀▀  ▀▀▀    ▀▀ ▀▀▀▀▀▀",
  "▀▀      ▀▀  ▀▀  ▀▀ ▀▀      ▀▀             ▀▀      ▀▀   ▀▀ ▀▀▀▀   ▀▀ ▀▀   ▀▀",
  "▀▀▀▀▀▀▀ ▀▀▀▀▀   ▀▀ ▀▀      ▀▀      ▀▀▀▀▀  ▀▀      ▀▀▀▀▀▀▀ ▀▀ ▀▀  ▀▀ ▀▀   ▀▀",
  "     ▀▀ ▀▀  ▀▀  ▀▀ ▀▀      ▀▀             ▀▀      ▀▀   ▀▀ ▀▀  ▀▀ ▀▀ ▀▀   ▀▀",
  "▀▀▀▀▀▀▀ ▀▀   ▀▀ ▀▀ ▀▀▀▀▀▀▀ ▀▀▀▀▀▀▀        ▀▀▀▀▀▀▀ ▀▀   ▀▀ ▀▀   ▀▀▀▀ ▀▀▀▀▀▀",
];

function firstRunBanner() {
  if (!process.stdout.isTTY || process.env.CI) return;
  const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "skill-land");
  const marker = join(dir, "welcomed");
  if (existsSync(marker)) return;
  try { mkdirSync(dir, { recursive: true }); writeFileSync(marker, new Date().toISOString() + "\n"); }
  catch { return; } // can't remember we showed it, so don't show it on every run
  const color = !process.env.NO_COLOR;
  const fit = (process.stdout.columns || 80) >= 80;
  // Rows fade from light mint at the top to brand emerald #59C378 at the bottom.
  // Without 24-bit color (macOS Terminal sets no COLORTERM) the same fade uses
  // the nearest 256-color steps, ending on 78 (#5FD787).
  const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM || "");
  const TOP = [200, 245, 214], EMERALD = [89, 195, 120];
  const FADE_256 = [194, 158, 121, 114, 78];
  const shade = (r) => !truecolor ? `38;5;${FADE_256[r]}`
    : "38;2;" + TOP.map((t, i) => Math.round(t + (EMERALD[i] - t) * r / (WORDMARK.length - 1))).join(";");
  const paint = (code, s) => color ? `\x1b[${code}m${s}\x1b[0m` : s;
  const green = (s) => paint(shade(WORDMARK.length - 1), s);
  // Tagline in muted off-white (#B4B4AC; 256-color 249) so it reads on dark backgrounds.
  const muted = (s) => paint(truecolor ? "38;2;180;180;172" : "38;5;249", s);
  const dim = (s) => paint("2;" + shade(WORDMARK.length - 1), s);
  const { version } = JSON.parse(readFileSync(join(HERE, "package.json"), "utf-8"));
  console.log();
  if (fit) WORDMARK.forEach((row, r) => console.log("  " + paint(shade(r), row)));
  else console.log("  " + green("SKILL-LAND"));
  console.log("\n  " + muted("install skills · where they belong · ") + dim(`v${version}`));
  // Full https:// URL so every terminal, macOS Terminal included, makes it clickable.
  console.log("\n  " + muted("made by  ") + green("magithar"));
  console.log("  " + muted("contact  ") + green("https://x.com/magithar"));
}

// ---------------------------------------------------------------- main

const argv = process.argv.slice(2);
// Before the banner: the answer is one line.
if (argv.includes("--version") || argv.includes("-v")) {
  console.log(JSON.parse(readFileSync(join(HERE, "package.json"), "utf-8")).version);
  process.exit(0);
}
firstRunBanner();
// Bare `skill-land` is what a newcomer types first: show what their agents have now
// and the three commands that matter, not the whole option reference.
if (argv.every((a) => a === "--verbose")) {
  const found = detectAgents();
  if (found.length) overview(found, argv.length > 0);
  console.log(`
  Get started

    Install a skill      skill-land owner/repo
    Check it landed      skill-land owner/repo --verify
    See every agent      skill-land --list

  It asks which of your agents to use. To name one: --for claude-code
${found.length ? "" : `
  Every file is copied, then read back. If anything didn't land,
  skill-land says so and exits with an error.
`}
  All options: skill-land --help
`);
  process.exit(0);
}

if (argv.includes("-h") || argv.includes("--help")) {
  console.log(`
  skill-land                 the skills each of your agents has, and any conflicts
  skill-land <source> [--for <agent>] [options]

    <source>     owner/repo | GitHub URL, or a link to one skill's folder
                 | raw .md URL | local path

  Options
    --for <agent>   target agent (repeatable, or comma-separated);
                    without it, asks which of the agents found here to use
    --skill <name>  which skill, when the source contains several
    --all           every skill in the source, not just one
    --verbose       full detail: hashes, what the skill contains, scan results
    --project       install into ./ instead of the user-global dir
    --dry-run       resolve and report, write nothing
    --verify        check an existing install, write nothing
    --discover      also ask a fresh agent session to list its skills
                    (claude-code, codex, gemini-cli, antigravity; others: not checked)
    --skip-security skip the SkillSpector scan (acknowledged, not silent)
    --strict        refuse to install anything SkillSpector flags
    --list          show known agents and their directories
    --version       print the version

  Copies every file in the skill, then reads each back. Exits non-zero if any
  file did not land where the agent actually reads.
`);
  process.exit(0);
}

if (argv.includes("--list")) {
  console.log("\n  agent             installs to                            also reads");
  console.log("  " + "-".repeat(74));
  for (const [k, a] of Object.entries(AGENTS)) {
    const writes = [a.global, ...(a.alsoWrite || [])], reads = a.alsoReads || ["-"];
    for (let i = 0; i < Math.max(writes.length, reads.length); i++)
      console.log(`  ${(i ? "" : k).padEnd(17)} ${(writes[i] || "").padEnd(38)} ${reads[i] || ""}`.trimEnd());
  }
  console.log("\n  --verify needs one complete copy in any of these, and no copy that differs.\n");
  process.exit(0);
}

// An unknown flag is an error, not ignored. `--verfy` meant "check, write
// nothing" and ran a full install; `--dryrun` would have written too.
const BOOL_FLAGS = new Set(["--project", "--dry-run", "--verify", "--discover",
  "--skip-security", "--strict", "--all", "--verbose"]);
for (const a of argv) {
  if (a.startsWith("-") && !BOOL_FLAGS.has(a) && a !== "--for" && a !== "--skill")
    die(`unknown option "${a}"\n         see skill-land --help`);
}

const flag = (n) => argv.includes(n);
const values = (n) => argv.reduce((acc, a, i) =>
  a === n && argv[i + 1] ? acc.concat(argv[i + 1].split(",")) : acc, []);

// Flags that consume the next argument; their values are not the source.
const VALUE_FLAGS = new Set(["--for", "--skill"]);
const source = argv.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(argv[i - 1]));
if (!source) die("no source given");

const ALIASES = { claude: "claude-code" };
let targets = [...new Set(values("--for").map((s) => s.trim()).filter(Boolean).map((s) => ALIASES[s] || s))];
for (const t of targets) if (!AGENTS[t]) die(`unknown agent "${t}"\n         known: ${Object.keys(AGENTS).join(", ")}`);

const isProject = flag("--project");
const verifyOnly = flag("--verify");
const dryRun = flag("--dry-run") && !verifyOnly; // --verify already writes nothing
const discoverFlag = flag("--discover");
const skipSecurity = flag("--skip-security");
const strict = flag("--strict");
const allSkills = flag("--all");
const verbose = flag("--verbose");

// --skill names one, --all takes every one. Asking for both is a contradiction
// about intent, not something to resolve by precedence.
if (allSkills && values("--skill").length)
  die("--all and --skill are mutually exclusive: --skill names one, --all takes every one");

const src = resolveSource(source);

// After the source is parsed, so a typo there is not reported after a question.
if (!targets.length) {
  const found = detectAgents();
  if (!found.length || !process.stdin.isTTY || !process.stdout.isTTY || process.env.CI)
    die(`no --for <agent> given\n` +
      (found.length ? `         found here: ${found.join(", ")}\n` : "") +
      `         known: ${Object.keys(AGENTS).join(", ")}`);
  targets = await askAgents(found, verifyOnly ? "Check which agent?" : "Install for which agent?");
}

const tmp = mkdtempSync(join(tmpdir(), "skill-install-"));
// On exit, not in a finally: die() exits directly and would leave the clone behind.
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
let failed = 0;
let leftovers = 0;
const skipped = [];
const landed = [];

const { root, within } = fetchSource(src, tmp);
const skillPaths = allSkills ? selectAll(within) : [selectSkill(within, values("--skill")[0])];

// With --all the per-skill detail becomes a wall nobody reads, and an unread
// report verifies nothing. Collapse to one line each unless asked otherwise.
// Two skills that install under one directory name would overwrite each other
// and both read back as verified (each check runs right after its own write).
// Refuse before writing anything.
const byName = new Map();
for (const p of skillPaths) {
  const n = skillNameOf(p, root);
  byName.set(n, [...(byName.get(n) || []), p]);
}
const clashes = [...byName].filter(([, ps]) => ps.length > 1);
if (clashes.length)
  die(`${clashes.length} install name(s) shared by more than one skill; they would overwrite each other:\n` +
    clashes.map(([n, ps]) => `           ${n}  ${ps.map((p) => p.replace(root, ".")).join(", ")}`).join("\n") +
    `\n         Give each a distinct frontmatter name, or install them one by one with --skill.`);

const quiet = allSkills && !verbose;
if (quiet) console.log(`\n  source   ${src.label}\n  skills   ${skillPaths.length} found`);

for (const skillPath of skillPaths) {
  const r = runSkill(skillPath, root, quiet);
  failed += r.failed;
  leftovers += r.leftovers || 0;
  if (r.skipped) skipped.push(r.name);
  else if (!r.failed) landed.push(r.fmName || r.name);
}

if (allSkills) {
  const n = skillPaths.length;
  console.log(`  ${n} skill${n === 1 ? "" : "s"}, ${failed} failed${skipped.length ? `, ${skipped.length} skipped by --strict` : ""}`);
  if (skipped.length) console.log(`  skipped  ${skipped.join(", ")}`);
  console.log();
}

// Once per agent, not per skill: a listing is one session however many skills.
// Only skills that passed file verification are looked up; a skill that never
// landed would just produce a second, redundant failure.
if (discoverFlag && !dryRun) {
  if (isProject) console.log("  --discover is skipped with --project: the listing runs from a neutral directory\n");
  else if (landed.length) {
    console.log("  discovery  fresh session, neutral directory\n");
    for (const t of targets) failed += discover(t, landed);
  }
}

// Printed before the verdict so a green "verified" is not the last word on a
// directory that holds more than the source does.
if (leftovers) {
  console.log(`  ${amber("warn")}  ${leftovers} leftover file${leftovers === 1 ? "" : "s"} not in the source. They may be stale, or added by you or the agent.`);
  console.log(`        The agent can still read them. Nothing was removed; review and delete by hand.\n`);
}

// A skill --strict refused was not installed, so the run did not do what was
// asked. It used to print "verified" and exit 0, which a CI gate reads as pass.
if (failed || skipped.length) {
  if (failed) console.error(`  ${red(`✗ ${failed} install(s) failed verification`)}`);
  if (skipped.length) console.error(`  ${red(`✗ ${skipped.length} skill(s) not installed: refused by --strict`)}  ${skipped.join(", ")}`);
  console.error("");
  process.exit(1);
}
// Close on the outcome in plain words: what is ready, and for which agent.
if (!dryRun) {
  const verdict = verifyOnly ? "verified existing install" : "verified";
  const who = targets.map((t) => AGENTS[t].display).join(", ");
  const what = landed.length === 1 ? `${landed[0]} is` : `${landed.length} skills are`;
  console.log(landed.length
    ? `  ${emerald(`✓ ${verdict}`)}  ${what} ${verifyOnly ? "installed" : "ready"} for ${who}\n`
    : `  ${verdict}\n`);
}
