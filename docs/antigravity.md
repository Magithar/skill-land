# Antigravity

[Back to the README](../README.md)

Antigravity loads skills at startup, so an install cannot be confirmed live. The
`agy` search path was stated by an Antigravity maintainer on 2026-09-05 in
[antigravity-cli#103](https://github.com/google-antigravity/antigravity-cli/issues/103#issuecomment-5547952239):

```
~/.gemini/config/skills            primary; independently confirmed by live testing
~/.gemini/skills                   fallback
~/.gemini/antigravity-cli/skills   fallback
```

`--for antigravity` writes to all three and says so. The `language_server` binary
contains `skillsPaths` and `skills_paths`, so this is a configurable list rather than a
single directory, and the maintainer statement covers the CLI — whether the IDE surface
reads the same list is **unverified**.

At `agy` 1.4.0 it also reads `~/.agents/skills` (see below); `--verify` looks there too, but
`skill-land` does not write to it.

Checked against the shipped binaries (Antigravity 2026-07-30 build, inspected
2026-09-05). `language_server` contains **no** `.gemini/*/skills` literal at all:
`skills_paths` is a repeated protobuf field, so the client passes the list in, and
skills resolve to `skills/<name>/` under a *customization root*. Both roots we write
to are named in the shipped strings and config:

- `~/.gemini/config/` holds `config.json` and `skills/` — the global root
- `~/.gemini/antigravity-cli/` — "The CLI is configured via
  `~/.gemini/antigravity-cli/settings.json`" (`language_server`)

1.1.0 and earlier also wrote `~/.gemini/antigravity/skills`, on the reasoning that
Antigravity created that directory itself. That reasoning was wrong: `app.asar` defines
`~/.gemini/antigravity` as `IDE_OLD_DATA_DIR`, the **legacy IDE data directory** being
migrated to `~/.gemini/antigravity-ide`. It was never a skills root. No longer written.

## Live verification

**`agy` 1.4.0, 2026-12-29:** `~/.agents/skills` is now read globally. A skill present only there was
listed by `agy -p /skills` from a neutral directory. The other directories were not retested.

**`agy` 1.1.27, 2026-09-05:** all five candidates were tested. A uniquely-named
canary skill was planted in each candidate directory and `agy -p "/skills"` run from
a neutral workspace:

| directory | listed? |
|---|---|
| `~/.gemini/config/skills` | **yes** |
| `~/.gemini/skills` | **yes** |
| `~/.gemini/antigravity-cli/skills` | **yes** |
| `~/.agents/skills` | no (yes as of 1.4.0) |
| `~/.gemini/antigravity/skills` | no |

All three directories `skill-land` writes to are read.

Two side findings: project-local `.agents/skills` is read only when the directory is
a **registered workspace** — being the current directory was not enough — and
`.antigravity/skills` and `.agy/skills` are not read at all.

Restart Antigravity fully after installing.
