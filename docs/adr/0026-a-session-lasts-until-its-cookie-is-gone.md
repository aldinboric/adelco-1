# A session lasts until its cookie is gone

A session used to carry an eight-hour absolute expiry, on the server's row and in the cookie's `Max-Age` alike, so every sign-in died within a working day whether anyone was using it or not. The workstation is a single office tool behind a sign-in, and the ask was that a sign-in last until the cookie is deleted from the browser, until the person signs out, or until the server revokes it — and still be defensible against the session-management standards (OWASP), which ask for an absolute expiry no token may outlive.

## Decision

A session lives **half a year (183 days)** — a policy span, comfortably under the 400 days RFC 6265bis caps a persistent cookie at (Chrome enforces the cap), so the cookie and the server's row share one span and a session never outlives its own cookie. What ends one earlier is revocation, and every revocation path that existed keeps working unchanged: the sign-out deletes the row and clears the cookie; an administrator disabling, demoting or resetting an account deletes its rows; a password or username change re-issues the session; a restore ends every session; and each request still refuses a row whose account is no longer active.

A request that finds a session with **less than half its span remaining renews it**: the row's expiry moves a full span out and the response re-sets the cookie with a fresh `Max-Age`. A session in active use therefore never runs out — it ends only by revocation or by abandonment — while an abandoned one still dies half a year after its last request, which is the absolute backstop the standards ask for. Once renewed, the remaining life is a full span again, so the write and the re-set cookie cost one per half-span of use (~three months), not one per request.

Nothing about the cookie's protections changes: `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, `Path=/`; the token is 32 random bytes and only its SHA-256 is stored, so a database leak yields nothing sign-in-able.

## Considered Options

- **A session cookie with no `Max-Age`** — rejected: it dies when the browser closes, which is the opposite of the ask; the sign-in must survive a restart.
- **No server-side expiry at all** — rejected: a stolen token would never die, and the standards require an absolute limit. The row expiry is that limit; it simply shares the cookie's span.
- **A fixed span with no renewal** — rejected: someone working daily would be signed out mid-morning when the span ran out. Renewal keeps active sessions alive while abandoned ones still expire.
- **A shorter sliding idle timeout** — rejected: that is the eight-hour behaviour being replaced; any idle timeout signs out a person who stepped away for lunch.
- **The browser maximum, 400 days** — the first span this decision used, alignment with the cookie cap making the two expiries coincide exactly; shortened to half a year by policy, since a workstation sign-in needs no more and a shorter span bounds what a stolen cookie is worth.
- **A span longer than 400 days** — impossible: browsers clamp a longer `Max-Age` to 400 days, and the server's row would then outlive its cookie, leaving zombie rows no request can ever reach.

## Consequences

- Deploying this signs nobody out: a row written under an older, shorter policy shows little time remaining, so its first request after the change renews it to a full span.
- `user_sessions` rows can now live up to half a year. The opportunistic purge on each new session keeps the table bounded by live sessions, which at this workstation's scale is a handful of rows.
- Renewing re-sets the cookie on an ordinary authenticated response, so any client that inspects `Set-Cookie` sees the session cookie refresh roughly every three months of active use — same token, new expiry.
