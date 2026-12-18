# A quote's Photo is stored once, by its content

An **Issued Quote** keeps a copy of every **Photo** its document prints, so deleting the **Product** or the **Service** from the catalog leaves the invoice looking as it did (ADR-0023). The copy is a file in `data/images/quotes/`, and until now each issue wrote a new one under a name stamped with the millisecond it was written and a few random characters.

Nothing about that growth belongs to the catalog. The same **Photo**, copied by eleven quotes, is the same picture eleven times — and eleven files, and one more for every **Line** of every quote ever issued. A store that grows with the number of quotes is the file count a backup archive is refused for — the entry cap `server/backupLimits.ts` sets — and it was already eleven files for the three invoices in the database this was found on.

So the copy is named by its bytes: a SHA-256 of the file, cut to 32 hex characters, reads `quote-<digest>.<ext>`. The first quote to carry a picture writes the file; every later one names the one it finds.

## Decision

Sharing the file is safe because of the rule that already deletes one. `removeImageFileIfUnused` asks `metal_products`, `issued_quote_items` and `services` whether any row still names the path before it unlinks anything, and a quote's delete asks it after its own rows are gone — so a shared name survives one quote's deletion and goes with the last one that carries it. There is no reference count to keep, and nothing new to keep in step.

The write is staged beside the name and renamed onto it. A freshly made name could be written in place, since no reader knew it yet; a shared one cannot, because a second quote may be reading the picture while the first is writing it. The rename makes the file appear whole or not at all, and the staged name carries no photo's extension, so what a crash leaves behind is debris the restore skips rather than a picture a row could name.

A name that already holds a file of another length is written again. The rename never exposes half a picture, but a write that never reached the disk can leave a copy shorter than the one it was cut from, and sharing would otherwise make that short copy every later quote's picture. The length is the cheap thing that notices.

The extension is the source's, so the bytes stay identical and `/api/images/quotes/:filename` serves them under the type they were stored as — a photo planted as a JPEG comes back an `image/jpeg`.

Old names stay valid, and there is no migration. A path is a string in `issued_quote_items`; a file an older database names keeps its timestamped name and is served exactly as before, and a quote issued now writes its own file beside it.

## Considered Options

- **Keep the timestamped name and dedupe by hashing on read** — rejected: every read would hash a file or scan the folder, and a clean-up would have to guess which of several identical names is the live one.
- **Store the digest in a column and keep one file per quote** — rejected: the duplication is in the file system, so the name is where the answer belongs. A column would repeat one string across rows that can already share one path.
- **Rename the copies already on disk to their hashes** — rejected: rewriting the files means rewriting rows and every archive that carries them to buy back some disk, and the store stops growing without it. What is written stays exactly as it is.
- **Give the quote a reference to the catalog's file instead of a copy** — rejected, and it is the decision ADR-0023 already made: the invoice outlives the row, whose **Photo** can be replaced at any moment.
- **Reuse an older timestamped copy when its bytes happen to match** — rejected: it would tie a new quote to a file whose other references can disappear independently, and would make the name depend on what a scan found rather than on the picture.

## Consequences

- Two quotes carrying one **Photo** carry one `product_image_path`. Deleting either keeps the file; deleting the last one that names it takes it away.
- `data/images/quotes/` grows with the distinct **Photos** the catalog holds, not with the number of quotes — which is what keeps the app's own backup inside the entry cap `BACKUP_LIMITS.maxEntries` sets.
- The same picture saved twice as two catalog rows — two Services with the same upload, say — lands as one file in the quote store, since the bytes are the bytes and both catalog photos are PNGs the store wrote. It is still two catalog files, which is the catalog's own naming and none of this decision. A file planted by hand under another extension keeps that extension, and so becomes a second name for the same bytes; nothing the store writes does that.
- An installation that already holds thousands of timestamped copies keeps them until the quotes carrying them are deleted. The one-off orphan clean-up left optional by the deployment findings is the way to reclaim that disk.
- Issuing a quote reads the source file once and hashes a few kilobytes to name it. That cost lands once per **Line**, as the copy always did.
