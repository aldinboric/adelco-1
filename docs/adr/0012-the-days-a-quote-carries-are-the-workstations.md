# The days a quote carries are the workstation's

A **Customer Quote** carries a date: the day printed on its documents, the day it is filed under, and the year its **Quote Number** begins with. That day is the one the workstation's own calendar shows — the day the person doing the selling is working in — and not the UTC day that happens to be current at the same moment.

The app already had one function that answered the question: `todayIsoDate()`, which the quote form opens on and the printed documents set in their header. The server did not use it. A draft issued with no date of its own, a **Copied Quote** and the filename of a downloaded backup each read `new Date().toISOString().slice(0, 10)` instead. After 16:00 in America/Vancouver those two answers differ by a day: the seller fills a quote on the 5th, the record says the 6th, and because the year inside the **Quote Number** is read from that date, an evening in December can file the quote under next year's sequence.

## Decision

`todayIsoDate()`, in `shared/format.ts`, is the one answer to "what day is it". The server imports it wherever it writes a date: the default a quote is issued with, the date a copy comes back on, and the stamp in the backup's filename. The one place that still computes a UTC day is the check in `parseIsoDate` that rejects an impossible calendar date, which is not a question about today at all — it must answer the same in every timezone.

## Considered Options

- **Record UTC and print the local day** — rejected: the archive and the document would state two different days for the same quote, and the year inside the number would follow the day nobody signed.
- **Store an instant and derive the day when reading** — rejected: the day is what the seller and the customer agreed; deriving it later answers with whatever workstation reads it, which is a different day on a different shift.
- **Trust the client to send its date everywhere** — rejected: the client does send the date it shows, but a default, a copied draft and a backup filename are written by the server, and a client that sends nothing still needs an answer.
- **Ask the browser for its timezone and convert on the server** — rejected: it adds a fact to every request to recover something the workstation already knows, and a stale or spoofed zone would file the quote on a day nobody worked.

## Consequences

- A quote issued at 18:00 records the day the seller worked, and its **Quote Number** carries that year.
- `AdelCo-Backup-<date>.zip` is named for the day it was downloaded, not for a day the downloader had not reached.
- The form, the record and the PDF read the same function, so the document a customer signs and the archive that records it agree, and a change to how the day is computed lands in one place.
- The generated date in the catalogs' headers is that same day, since they print it from the same function.
- A record now depends on the workstation's timezone, and two workstations on different days would stamp different days. That is the intended trade: the day a person works is the day the quote carries.
