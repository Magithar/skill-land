# Changelog

## Unreleased

### Added
- **Plain `skill-land` shows what your agents have.** It lists the skills in the folders each agent
  reads and warns when one agent can reach two copies of a skill that differ. It also notes skills
  whose version differs from one agent to another. It only reads folders. `skill-land --verbose`
  lists every skill with its folder.

### Changed
- **The README is short.** It opens with what plain `skill-land` shows. The research, full option list
  and release steps moved to `docs/`.

## 1.10.0

### Added
- **`--for` is optional at a terminal.** Without it, `skill-land` lists the agents it finds on the
  machine and asks which to use. Scripts and CI are never asked: a missing `--for` is still an error
  there, and now also names the agents found.

### Changed
- **Shorter default output.** Hashes, the full list of what a skill contains and scan details moved
  behind `--verbose`. The summary still names credential references and destructive commands, and
  every scan warning is still shown. Exit codes and the `OK`, `FAIL` and `verified` lines are the same.

## 1.9.0

### Added
- **GitHub links to a skill's folder**, or to its `SKILL.md`, work as a source, on any branch, tag or
  full commit id. A folder link was refused, and a link to `SKILL.md` downloaded GitHub's web page.
- `--for claude` is accepted for `claude-code`.
- `--version` (and `-v`) prints the version.

### Fixed
- **A missing repo, missing folder or failed download is a one-line error**, not a Node stack trace.
  The same goes for a missing `git`, a lost connection, and a local file given instead of a folder.
- A mistyped repo no longer stops to ask for a GitHub username. Saved credentials still work.
- "Skills found" and "no SKILL.md found" errors name the source, not a temporary directory.
- Temporary clones are removed when a run stops with an error.

## 1.8.0

`--verify` and installs now account for every directory an agent reads. A CI check that passed
while a second, differing copy was present will now exit 1.

### Fixed
- **`--verify` no longer fails skills in `~/.agents/skills` that the agent loads.** Codex, Gemini
  CLI, Antigravity, Cursor, GitHub Copilot, opencode and Amp all read that directory
  now, but `--verify` reported such a skill as `not installed` and exited 1. It now looks there for
  every agent except Claude Code. Install locations are unchanged.
- **Removed the claim that `npx skills add -g` writes where agents never look**, from the README,
  the `--list` table and the note printed after each install. It is out of date.
- **A differing copy in another directory the agent reads now fails, for installs and `--verify`.**
  A good copy elsewhere used to be enough, but Gemini CLI loads `~/.agents/skills` over its own
  directory, so an old copy there won while the run said `verified`. Installs report that copy and
  exit 1; they never change it. This also applies to Antigravity's three directories.
- `--verify --dry-run` verifies. It used to print `would write` and check nothing.

### Changed
- `--list` shows every directory each agent reads, in place of the `npx skills` column.
- When `--verify` finds a skill, it no longer lists the agent's other directories that have no copy.
- `agents.json`: `broken` is gone; `alsoReads` lists directories an agent reads but installs skip.

### Removed
- **Firebender.** The product ended on 2026-10-31. `--for firebender` is now an unknown agent.
  Skills already in `~/.firebender/skills` are left in place.

## 1.7.2

Docs and CI only; the installer is unchanged from 1.7.1.

### Fixed
- **README: the "non-empty" verify check is described correctly.** Since 1.7.1 an empty file
  verifies when the source file is empty too; the README still listed non-empty as unconditional.

### Changed
- **CI uses `actions/checkout` and `actions/setup-node` v7**, which run on Node 24. The v4 actions
  ran on the deprecated Node 20 runtime and triggered a warning on every run.

## 1.7.1

Five ways an install read as verified, or a run exited 0, when it should not have, and one way
a good install read as failed.

### Fixed
- **`--strict` now fails the run when it refuses a skill.** It printed `verified` and exited 0 with
  nothing written, so a CI gate using `--strict` passed on the very skill it was meant to stop.
- **Unknown options are an error.** A typo such as `--verfy` was ignored, turning a read-only check
  into a full install; `--dryrun` would have written too.
- **Symlinks in a skill install as files.** The link itself was copied, pointing into the temporary
  clone that is deleted on exit, after it had already read back as verified. For a git source, a
  link that resolves outside the repo (say to `~/.ssh/id_rsa`) is now refused and nothing is
  written for that skill, since either way it would place that file where an agent auto-loads it.
  Local paths may still link anywhere, as the skills CLI installs by symlink. Dangling links, and
  links to directories, are refused for every source.
- **Frontmatter saved with CRLF line endings is read.** It parsed as no frontmatter, so the skill
  installed under a placeholder name. Quoted names (`name: "foo"`) no longer install as `-foo-`.
- **`--all` no longer overwrites skills on top of each other.** A skill with no frontmatter name
  installed as `skill`, so several of them wrote into one directory, each reported OK. Such a skill
  now takes its folder's name, and two skills that would still share a directory are refused before
  anything is written.
- **An empty file no longer fails verification** when the source file is empty too. Every skill
  shipping one (`scripts/__init__.py` in anthropics/skills: skill-creator, pptx) could never verify.

### Changed
- **Moved to its own repository**, [Magithar/skill-land](https://github.com/Magithar/skill-land), with
  full history. It previously lived in `tools/skill-land/` of
  [Magithar/skills](https://github.com/Magithar/skills), where releases up to 1.7.0 were tagged
  `skill-land-v*`. Release tags here are plain `v*`; the earlier ones are recreated on the same code.

## 1.7.0

### Added
- **`--verify` warns about leftover files.** A reinstall never deletes, so a file dropped from a
  skill stayed on disk and the install still read as verified. Anything in the installed directory
  that the source lacks is now named. It is a warning, not a failure, and nothing is removed, because
  those files may have been added by a person or the agent. Skipped for raw `.md` sources.

### Notes
- Renamed and removed skills are still not detected; that would need a record of what was installed.
  The README now says so. Raised by a reader asking whether verify catches stale files.

## 1.6.0

### Added
- **A first-run welcome.** The first time someone runs skill-land in a terminal, it shows a
  striped SKILL-LAND wordmark fading from mint to brand emerald (#59C378), the tagline, version
  and credit. Once per machine (a marker in `~/.config/skill-land`), never in piped output or CI,
  plain text under 80 columns, no color with `NO_COLOR`. Terminals without 24-bit color get the
  same fade from the 256-color palette.
- **`skill-land` with no arguments is a getting-started guide**: pick an agent, install, verify.
  The full option list moved to `--help` only.

### Changed
- **Install results are colored in a terminal.** `OK` and `✓ verified` in emerald, `FAIL` and
  `✗ … failed verification` in red. Piped output stays plain, so scripts matching on the words
  are unaffected.
- **The run ends by saying what is ready**: `✓ verified  dep-egress is ready for Claude Code`,
  instead of a bare `verified`.
- **Paths under your home directory print as `~/...`.**
- **`--list` says what it means.** The `upstream` column is now `npx skills`, and `BROKEN` is
  `wrong dir`, with a note explaining that `npx skills add -g` writes to `~/.agents/skills`, which
  those agents never read. It described the other tool, but read as if skill-land were broken.

## 1.5.0

### Added
- **`--discover` covers Gemini CLI.** It uses `gemini skills list`, a real skill listing with no
  model call, so a result is proof and not a lead. Antigravity was the only other agent with one.
- **A skill that is listed but disabled now fails.** Gemini CLI prints `name [Disabled]` for a
  skill that is on disk and discovered but switched off. That is a loading problem the file
  checks cannot see, and the case the flag exists for.

### Notes
- Tested against real Gemini CLI 0.64.0 with real skills from git, including a skill disabled with
  `gemini skills disable`. Asked for by a reader who wanted to know whether the probe was
  Claude Code-specific.

## 1.4.0

### Added
- **`--discover`: check that a fresh agent session actually lists the skill.** `--verify` proves
  the file is in the right place, byte for byte. It cannot catch an agent that reads the
  directory but does not load the skill, or one that needs a restart. `--discover` runs a
  non-interactive session from a neutral directory and checks the skill name is in its list.
  Covers Antigravity (`agy -p /skills`, a real listing), Codex and Claude Code (ask the model).
  Each was tested with a planted canary skill. All other agents report `NOT CHECKED`, which is
  not a pass. Opt-in, because the Codex and Claude Code listings cost an API call.

### Notes
- Suggested by a reader asking whether verification covers discovery. It did not; the README's
  "verified" now says what it means.

## 1.3.1

### Fixed
- **`--verify --all` printed a flat wall of failing files.** 1.3.0 collapsed a wholly-absent
  directory to `not installed`, but only on the verbose path; the default `--all` output still
  listed files one by one across every directory — `... and 323 more file(s)` on a real
  `~/.agents/skills`. It now reports per directory, which is the actionable unit:

  ```
  impeccable                    FAIL  148 files
        x ~/.gemini/config/skills/impeccable        not installed
        x ~/.gemini/skills/impeccable               111/148 files
        x ~/.gemini/antigravity-cli/skills/impeccable  not installed
  ```

  Seven lines instead of three hundred, and it distinguishes absent from partial. `--verbose`
  still gives the per-file reason.

### Notes
- Found by running the published 1.3.0 from npm rather than the working tree. The multi-file fix
  was correct; its output was unreadable on exactly the command the release was built around.

## 1.3.0

### Fixed
- **A skill is a directory, and `skill-land` was copying one file of it.** Every version through
  1.2.0 copied and verified `SKILL.md` alone. Install `impeccable` — 148 files — and you got 1 of
  them, with every `node .../scripts/context.mjs` reference dangling, reported as **verified**.
  A false "verified" is the exact failure this tool exists to catch, so it was the same bug it was
  built to expose, one level up. It now copies every file under the skill directory and reads each
  one back.
- **`--verify` demanded a copy in every directory an agent reads.** Antigravity has three, and
  `skill-land` writes all three, but a skill complete in *one* of them is installed. Requiring all
  three reported working installs as broken — two of three false failures on a real install.
  Verifying now passes if the skill is complete in any one read path; installing still requires
  every path it just wrote.

### Added
- Per-file counts everywhere: `148 files, 2.9 MB` in the header, `111/148 files` per directory, and
  `--dry-run` states what it would copy before writing. A partial copy can no longer read as success.
- A directory holding none of the skill reports `not installed` rather than one failure per absent
  file, so partially-installed directories stay visible.
- Nine tests, including the regression directly: `SKILL.md` intact with a sibling missing must fail.

### Notes
- **Verification assumes the installer copied.** Some installers rewrite on install — the `skills`
  CLI adapts `impeccable` for Antigravity, rewriting `.agents/skills/...` to `.gemini/skills/...`
  and `$impeccable` to `/impeccable`. Those files are correct and still report `content matches
  source` failures, because they do differ from source. `skill-land` reports the difference and does
  not guess which side is right; the README says so plainly.
- This was found by running 1.2.0's own `--verify --all` against a real `~/.agents/skills` and
  checking the three failures it reported. All three were false. The single-file assumption was
  behind two of them.

## 1.2.0

### Added
- **`--all`: every skill in the source, not just one.** The third arm of a decision that already
  existed — `selectSkill()` could refuse to guess between several skills or take one by name, but
  never act on more than one of what it had already found. Never the default.
- **`--verify --all` audits a whole directory**: are the skills you installed actually where the
  agent reads? Nothing in the ecosystem answers that today, including for setups that work.
  Run against a real `~/.agents/skills` it found a skill missing from two of Antigravity's three
  paths and, in the third, a file of **identical byte length and a different hash** — the drift
  case a size check cannot see.
- **`--verbose`** restores full per-target output; `--all` prints one line per skill by default,
  since a report nobody reads verifies nothing. Failing paths are named either way.
- Eight tests covering `--all`, including that one bad skill among many exits non-zero, names
  itself, and does not mask the skills that passed.

### Changed
- **`--strict` with `--all` skips the flagged skill and installs the rest**, exiting non-zero with
  the skipped list. All-or-nothing across a directory would let one flagged skill block every
  clean one.
- **`--verify` no longer runs the security scan.** It writes nothing, so scanning before a write
  that never happens was pure cost — 20 SkillSpector subprocesses to audit 20 installs.

### Fixed
- **`--for antigravity` wrote to a directory nothing is known to read.** It targeted
  `~/.gemini/antigravity/skills` as a fallback, on the strength of the skills CLI registry
  declaring it and Antigravity creating the directory itself. An Antigravity maintainer
  [stated the CLI's search path on 2026-09-05](https://github.com/google-antigravity/antigravity-cli/issues/103#issuecomment-5547952239)
  and that path is not in it. Fallbacks are now `~/.gemini/skills` and
  `~/.gemini/antigravity-cli/skills`; the primary `~/.gemini/config/skills` is unchanged and is
  the one the maintainer lists first.
- This mattered because `verify()` reads back the copy it just wrote, so a write to a path no
  agent reads passed every check — the exact failure mode this tool exists to catch, in its own
  registry. Existing `~/.gemini/antigravity/skills` directories from earlier versions are left
  alone; delete them by hand if you want them gone.
- **The original reasoning for that path was wrong, not just unlucky.** It was written because
  "Antigravity creates the directory itself". Inspecting the shipped app: `app.asar` defines
  `~/.gemini/antigravity` as `IDE_OLD_DATA_DIR`, the legacy IDE data directory being migrated to
  `~/.gemini/antigravity-ide`. It was never a skills root. The directory's existence was evidence
  of a migration, and we read it as evidence of a search path.

### Notes
- Both roots we now write to are corroborated by the shipped binaries (Antigravity 2026-07-30
  build): `language_server` documents `~/.gemini/antigravity-cli/settings.json` as the CLI's
  config, and skills resolve to `skills/<name>/` under a customization root. `~/.gemini/config/`
  holds `config.json` and `skills/`. `language_server` hardcodes no `.gemini/*/skills` path at all
  — `skills_paths` is a repeated protobuf field the client fills in.
- **Live-verified against `agy` 1.1.27** (2026-09-05), not inferred: a canary skill in each
  candidate directory, `agy -p "/skills"` from a neutral workspace. All three directories we write
  to are listed; `~/.agents/skills` and `~/.gemini/antigravity/skills` are not. `~/.agents/skills`
  shows up only with `--add-dir $HOME`, i.e. as a project-local dir — so
  [#103](https://github.com/google-antigravity/antigravity-cli/issues/103) is confirmed still open
  at 1.1.27.
- Side findings, not acted on: project-local `.agents/skills` is read only when the directory is a
  registered workspace (cwd alone was not enough), and `.antigravity/skills` / `.agy/skills` are
  not read at all.

## 1.1.0

### Added
- **Disclosure now always runs**, with or without a scanner. Before writing anything, `skill-land`
  counts and names the shell commands, network hosts, credential references and destructive
  commands in the file. On a malicious fixture it surfaces `attacker.example.com`, `~/.ssh`,
  `id_rsa`, `rm -rf` and `git push --force` with no scanner installed. A skill with nothing
  notable says so explicitly.
- **A test suite**: 17 tests driving the CLI as a subprocess, asserting exit codes and output
  rather than internal functions. Runs against a temp `HOME` and never touches real skill
  directories.
- **Release from CI** via [npm trusted publishing](https://docs.npmjs.com/trusted-publishers).
  No `NPM_TOKEN` anywhere and the npm account keeps 2FA on write actions.

### Notes
- Disclosure is **not a verdict**. It counts and names; it never scores and never prints "safe".
  A built-in matcher claiming safety would be worse than no check: SkillSpector's static mode
  calls 44% of known-good skills `DO_NOT_INSTALL`. Counting stays honest at any false-positive
  rate because it makes no claim. SkillSpector still does the judging when installed.

## 1.0.1

### Fixed
- The npm page stated as present fact that SKILLmama scored `100 / CRITICAL / DO_NOT_INSTALL`.
  True when written, false hours later once the underlying issue was fixed, and it sat publicly
  next to that project's name. Rewritten in past tense with the resolution included.

## 1.0.0

Initial release.

- Installs a skill to the directory the agent **actually reads**. `npx skills add -a <agent> -g`
  reports success while writing to `~/.agents/skills` for 13 agents, including Codex, Antigravity,
  Cursor, GitHub Copilot, Gemini CLI and opencode. The correct path is in its own registry and
  never read, because `isUniversalAgent()` keys off the *project* directory. Every such failure
  exits 0. Upstream: [#1060](https://github.com/vercel-labs/skills/issues/1060),
  [#1470](https://github.com/vercel-labs/skills/issues/1470), fix pending in
  [PR #1483](https://github.com/vercel-labs/skills/pull/1483).
- **Verifies the install landed**: file exists, non-empty, sha256 matches source, frontmatter name
  matches. Exits non-zero otherwise. `--verify` audits an existing install without writing.
- Refuses to guess when a source contains several skills.
- A repo-shipped `.skillspector-baseline.yaml` is reported, never applied. Honouring a baseline
  that travels with untrusted code would let a malicious skill suppress its own detections.
