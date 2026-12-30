# What "verified" means

[Back to the README](../README.md)

Installers report success without reading anything back. If a copy is partial, stale or in a
directory the agent does not read, the install still says "Done" and the skill never shows up.
`skill-land` reads every file back and exits non-zero when something is missing or different.

A skill is a **directory**, not a file. `skill-land` copies every file under it and reads
each one back. For each file:

1. file exists at the target path
2. non-empty, unless the source file is empty too
3. byte-identical to the source
4. frontmatter `name` matches the source (`SKILL.md` only)

Any failure prints the specific check that failed and **exits non-zero**. A write that
throws (permissions, read-only directory) is reported as a failed install, not a crash.

Self-contained skills are unaffected — the directory holds one file, so one file is copied.
Multi-file skills are the reason this matters: `impeccable` ships 148 files, and an install
of only its `SKILL.md` leaves every `node .../scripts/context.mjs` reference dangling.

Where an agent reads several directories, `--verify` needs a complete copy in **one of them**.
A directory with no copy is fine: requiring every fallback to hold one reports working installs
as broken.

A copy that **differs** from the source fails, even beside a good one, because the agent may load
it instead. Gemini CLI 0.64.0 does: with an old copy in `~/.agents/skills` and a new one in
`~/.gemini/skills`, it loads the old one. Installing checks for this too:

```
  Gemini CLI
    OK    ~/.gemini/skills/dup  1/1 file
    FAIL  ~/.agents/skills/dup  0/1 file
            x SKILL.md
              content matches source: 49 bytes sha c63e350bd8c8 vs 47 bytes sha d895f6e179f6
    note  Gemini CLI also reads the differing copy and may load it instead; update or remove it
```

`skill-land` never changes or deletes that other copy.

## Leftover files

Installing copies over the top and never deletes, so a file dropped from a skill stays on disk
after a reinstall. `--verify` lists anything in the installed directory that the source does not
have:

```
OK    ~/.codex/skills/pack  3/3 files  (verify only)
WARN  ~/.codex/skills/pack  1 leftover file not in the source: scripts/old.sh
```

This is a warning and does not change the exit code, because an installed directory can also hold
files a person or the agent added, and nothing here can tell those from stale ones. `skill-land`
never deletes them. It is skipped for a raw `.md` source, which only knows about `SKILL.md`.

## What it cannot tell you

Verification assumes the installer **copied**. Some installers **rewrite** on install — the
`skills` CLI adapts `impeccable` for Antigravity, changing `.agents/skills/...` paths to
`.gemini/skills/...` and `$impeccable` to `/impeccable`. Those files are correct and will
still report `content matches source` failures, because they genuinely differ from the source.
`skill-land` reports the difference and does not guess which side is right.

**Renamed and removed skills are not detected.** `skill-land` keeps no record of what it installed,
and the install directory comes from the skill's `name`. After a rename the old directory stays
next to the new one, and `--verify` only looks at the new one. A skill removed from its source is
never looked at. There is no uninstall command, so delete the old directory by hand.

Tested against: truncated file, wrong skill in the right place, missing file,
unwritable destination, and a skill present only in
`~/.agents/skills` (reported OK for agents that read it, FAIL for Claude Code).

## Does the agent actually load it? `--discover`

Everything above proves the bytes are on disk. It does not prove the agent loads them: it may
need a restart, reject the frontmatter, or read the directory only in some workspaces.
`--discover` starts a fresh non-interactive session from a neutral directory and checks that the
skill name appears in what the agent says it can see.

```bash
skill-land Magithar/SKILLmama --for codex,antigravity --discover
```

| Agent | Listing used | Kind |
|---|---|---|
| Antigravity | `agy -p /skills` | a real skill list |
| Gemini CLI | `gemini skills list` | a real skill list, with enabled/disabled state |
| Codex | `codex exec "list your skills"` | asks the model |
| Claude Code | `claude -p "list your skills"` | asks the model |

Each was tested by planting a uniquely named canary skill and confirming it appeared, then with
real skills from git. A skill that is listed but switched off (Gemini CLI prints `[Disabled]`)
fails: on disk and listed is not the same as loaded. Every other agent reports `NOT CHECKED`,
never a pass: an unknown is not a success. A missing binary or a timeout is also `NOT CHECKED`;
only a completed listing that lacks the skill fails the run.

The Codex and Claude Code listings go through the model, so they cost an API call and a `FAIL`
is a lead to investigate, not proof. It is opt-in for that reason, and skipped with `--project`.
