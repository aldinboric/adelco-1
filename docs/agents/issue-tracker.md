# Issue tracker: local files

Issues, specs and tickets for this repo live as **local markdown files**, not on GitHub. No `gh` involved.

Everything sits under `.scratch/`, which is gitignored — the tracker is session-local by design.

## Layout

```
.scratch/<feature>/
├── spec.md                  ← written by /to-spec
├── map.md                   ← wayfinder map (only for /wayfinder efforts)
└── issues/
    ├── 001-slug.md          ← one file per ticket, written by /to-tickets
    ├── 002-slug.md
    └── done/                ← finished tickets get moved here
```

`<feature>` is a short slug for the effort, e.g. `.scratch/line-module/`.

## Ticket file format

```markdown
---
title: "Add shared/quoteLine.ts with lineTotalCents"
status: open            # open | claimed | done
labels: [ready-for-agent]
blocked-by: []          # ticket numbers, e.g. [001]
---

Blocked by: #001        ← keep this line in sync with blocked-by (canonical marker)

Self-contained ticket body: goal, files, acceptance criteria, test command.

## Log

- 2026-11-28: created
```

Ticket numbers are zero-padded (`001`, `002`, …), next number = max existing + 1.

## Conventions

- **Create a ticket**: write `.scratch/<feature>/issues/NNN-slug.md` with the frontmatter above.
- **Read a ticket**: read the file.
- **List tickets**: `ls .scratch/<feature>/issues/*.md`; filter by status with
  `grep -l 'status: open' .scratch/<feature>/issues/*.md`.
- **Blocking**: a ticket is blocked while any number in `blocked-by` has `status != done`.
  Keep the `Blocked by: #<n>, #<n>` line at the top of the body in sync — it is the canonical marker.
  A ticket is unblocked when every blocker is `done`.
- **Count open blockers**: `for b in $(yq .blocked-by file.md); do ...` — or by hand:
  `grep 'status:' .scratch/<feature>/issues/0$b.md`. Zero non-done blockers = startable.
- **Claim**: set `status: claimed` and add `- <date>: claimed by <session>` to the Log.
- **Comment / progress**: append a dated line under `## Log`.
- **Labels**: edit the `labels:` frontmatter list. Label strings come from `docs/agents/triage-labels.md`.
- **Close**: append a closing note to the Log, set `status: done`, move the file to `issues/done/`.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

PRs still go to GitHub when the work is pushed, but they are not triaged here.

## When a skill says "publish to the issue tracker"

Write a local ticket file as above.

## When a skill says "fetch the relevant ticket"

Read the local file under `.scratch/<feature>/issues/`.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single file with **child** ticket files.

- **Map**: `.scratch/<feature>/map.md`, holding Notes / Decisions-so-far / Fog. Labelled `wayfinder:map` in its frontmatter.
- **Child ticket**: a file in `issues/` with `Part of: map` at the top of the body and a `wayfinder:<type>` label (`research`/`prototype`/`grilling`/`task`).
- **Blocking**: `blocked-by` as above.
- **Frontier query**: list `status: open` tickets, drop any with a non-done blocker or `status: claimed`; first in number order wins.
- **Claim**: set `status: claimed` — the session's first write.
- **Resolve**: append the answer to the ticket Log, set `status: done`, move to `issues/done/`, then append a pointer to the answer in the map's Decisions-so-far.
