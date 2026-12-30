# Usage

[Back to the README](../README.md)

```bash
npx skill-land                                      # what each agent has, and any conflicts
npx skill-land <source> [--for <agent>] [options]   # install, then verify
npm install -g skill-land                           # or install it, and drop the npx
```

The examples use [SKILLmama](https://github.com/Magithar/SKILLmama), a capability discovery skill by
the same author.

Without `--for`, `skill-land` lists the agents it finds on your machine and asks which to use. In a
script or CI it never asks: a missing `--for` is an error, so a run does not depend on the machine.

`<source>` is `owner/repo`, a GitHub URL, a raw `.md` URL, or a local folder. A GitHub link to one
skill's folder works too, copied straight from the browser, on any branch, tag or commit:

```bash
npx skill-land https://github.com/anthropics/skills/tree/main/skills/pdf --for claude-code
```

## Options

| Option | Effect |
|---|---|
| `--for <agent>` | target agent; repeatable or comma-separated (`claude` is short for `claude-code`) |
| `--skill <name>` | which skill, when the source contains several |
| `--all` | every skill in the source, not just one |
| `--verbose` | full detail: hashes, everything the skill contains, scan results; per-skill detail with `--all` |
| `--project` | install into `./` instead of the user-global directory |
| `--dry-run` | resolve and report, write nothing |
| `--verify` | check an existing install, write nothing |
| `--discover` | also ask a fresh agent session to list its skills (claude-code, codex, gemini-cli, antigravity) |
| `--skip-security` | skip the SkillSpector scan (acknowledged, not silent) |
| `--strict` | refuse to install anything SkillSpector flags |
| `--list` | show known agents and their directories |
| `--version` | print the version |

## Examples

```bash
# install and verify
skill-land Magithar/SKILLmama --for codex,antigravity

# audit an install someone else did
skill-land Magithar/SKILLmama --for codex --verify

# audit every skill you have, however it was installed
skill-land ~/.agents/skills --for antigravity --verify --all
```

## Skill discovery

Walks up to 10 levels, skipping only `.git`, `node_modules`, `.venv` and
`__pycache__`, with a symlink-loop guard. Project-specific folder names are
deliberately not hardcoded: a repo whose skill lives in `assets/` is legal, and
skipping it produced a false "no SKILL.md found".

When a source contains more than one skill the tool **refuses to guess**. It lists
what it found and exits non-zero until you pass `--skill <name>`:

```
$ skill-land product-on-purpose/pm-skills --for codex
  error  78 skills found; refusing to guess.
         Pick one with --skill <name>:
           define-hypothesis    ./skills/define-hypothesis/SKILL.md
           ...
```

## Auditing a whole directory

`--all` takes every skill in the source instead of one. It is never the default:
[`selectSkill()`](../skill-land.mjs) refuses to guess when a source holds several,
and `--all` is you saying you meant all of them.

The use it was built for is `--verify --all` — checking whether the skills you
already installed are where the agent actually reads, whatever put them there.
That question is unanswerable today even if your setup works, because nothing in
the ecosystem reads an install back:

```
$ skill-land ~/.agents/skills --for claude-code --verify --all

  source   /Users/you/.agents/skills
  skills   14 found
  archify                       FAIL  312 files
        x ~/.claude/skills/archify  not installed
  hyperframes-animation         OK    122 files
  ...
  impeccable                    FAIL  148 files
        x ~/.claude/skills/impeccable  111/148 files
  ...
  14 skills, 2 failed
```

`impeccable` is why the check compares every file: the directory is there and looks installed to
`ls`, but 37 of its 148 files are missing or differ from the source.

The source is what installs are compared against. If the agent reads the source directory itself
(`~/.agents/skills` with `--for codex`), each skill matches itself, so this confirms the location
and not that the files are current. Compare against the original repo for that.

One line per skill, because a report nobody reads verifies nothing; `--verbose`
restores the full per-target output. Failing paths are always named — a summary
you have to re-run to act on is not a summary.

With `--strict`, a flagged skill is skipped and the rest still install; the run
exits non-zero and lists what it skipped. All-or-nothing across a directory would
let one flagged skill block every clean one.
