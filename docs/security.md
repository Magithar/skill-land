# Security scan

[Back to the README](../README.md)

Skills run with full agent permissions, and this tool writes a file fetched from a URL into a
directory an agent auto-loads. So it scans before writing, delegating to
[NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) rather than reimplementing it:

```bash
uv tool install git+https://github.com/NVIDIA/skillspector.git
```

## What always runs: disclosure

A skill is instructions an agent executes with full permissions, so before writing anything
`skill-land` shows what is actually in the file. No dependencies, so it runs for everyone. By default
that is one line, which names credential references and destructive commands and counts the rest:

```
contains 3 shell commands, 1 network host, 5 credential refs (AWS_SECRET_ACCESS_KEY, ~/.ssh, +2 more), 2 destructive commands (rm -rf, git push --force)
```

`--verbose` lists all of it. Add `--dry-run` to read it before anything is written:

```
contains
    3  shell commands        curl, rm, git
    1  network hosts         attacker.example.com
    5  credential refs       AWS_SECRET_ACCESS_KEY, ~/.ssh, id_rsa, ~/.aws
    2  destructive commands  rm -rf, git push --force
```

A skill with nothing notable says so:

```
contains  no shell commands, network calls or credential references
```

**This is disclosure, not a verdict.** It counts and names; it never scores and never prints
"safe". That distinction is deliberate. A built-in matcher that declared a skill safe would be
worse than no check, and the numbers below show why. Counting stays honest at any false-positive
rate because it makes no claim.

## What runs when available: SkillSpector

**It reports, it does not block.** That is a measured decision, not a shortcut.

Scanning 18 known-good skills already installed on a dev machine (2026-08-08, SkillSpector
v2.8.1, `--no-llm`):

| Verdict | Count |
|---|---|
| SAFE | 1 |
| CAUTION | 9 |
| **DO_NOT_INSTALL** | **8 (44%)** |

The failure mode is worth understanding, because it is not random. A skill that *documents* attack
patterns gets flagged for *containing* them: the static matcher has no negation handling, so a rule
saying "reject skills that bypass safety checks" reads identically to a skill saying "bypass safety
checks".

[SKILLmama](https://github.com/Magithar/SKILLmama) was a worked example. Its security checklist
scored `CRITICAL` until four DISCARD criteria were reworded to say the same thing in different
words; it now scores `7 / LOW / SAFE`. Its behaviour never changed, only its vocabulary. Adding an
explicit user-consent section was also tested and made the score **worse**, because describing a
safeguard trips the same patterns as describing the danger.

A gate that blocks 44% of legitimate skills does not make anyone safer; it teaches people to pass
the override flag reflexively. So findings are surfaced with file and line, and the decision stays
with the user. `--strict` blocks on a flag for anyone who wants that.

| SkillSpector verdict | Default | `--strict` |
|---|---|---|
| `SAFE` | installs | installs |
| `CAUTION` | installs, findings shown | installs |
| `DO_NOT_INSTALL` | installs, findings shown | **refuses, exit 1** |
| scanner error | `treated as NOT scanned` | same |
| not installed | `NOT SCANNED` (install command with `--verbose`) | same |

## Baselines are reported, never applied

A skill repo can ship `.skillspector-baseline.yaml` to suppress findings. This installer scans
**without** it, deliberately: a baseline that travels with untrusted code would let a malicious
skill silence its own detections. SkillSpector does not auto-discover baselines either (verified:
a baseline in the scanned directory has no effect unless `--baseline` is passed), so honouring one
found in a fetched repo would be strictly less safe than the default.

Instead its presence is surfaced as a fact about the skill, which is itself a signal:

```
security SAFE  by SkillSpector
         NOTE this repo ships a baseline suppressing 2 finding(s).
              Scanned WITHOUT it: a baseline from an untrusted repo can hide real findings.
```

`--no-llm` is always passed. Without it SkillSpector requires an LLM provider and exits 2 with no
credentials, which would silently degrade this gate to a no-op for anyone without an API key. A
check that did not run must never read as a check that passed.
