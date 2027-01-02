# Deploying jqtenterprises.com

Static site on GitHub Pages, served through Cloudflare. Pushing to `main`
publishes, usually within a minute or two.

    git push origin main

There is no build step. What is in the repository is what is served.

---

## Security headers

**Status as of 2026-09-06: not yet applied. The live site sends none.**

A scan grades the site F for this, and the reason is worth stating plainly rather
than filing under housekeeping: this site spends most of its length arguing that
Kept is built with unusual care, and Kept genuinely is. `kept.jqtenterprises.com`
sends a full header suite with 26 QA assertions guarding it. The site selling it
sends nothing. Anyone technical who checks finds that gap in fifteen seconds, and
the buyer most likely to check is the one who reads the record section.

### Why it is not already fixed

GitHub Pages cannot set custom response headers. That is a real constraint of the
host, not an oversight in the repository, and no file committed here can change
it. The apex is proxied through Cloudflare, which can.

### The fix

Cloudflare dashboard, `jqtenterprises.com` zone:

**Rules → Transform Rules → Modify Response Header → Create rule**

Name it `security headers`. Condition: `Hostname equals jqtenterprises.com`.
Then add each of the following as a **Set static** header.

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | `geolocation=(), microphone=(), camera=(), payment=(), usb=(), interest-cohort=()` |

And the content security policy, as one line:

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests
```

### Why the policy says what it says

Every clause was derived from what the site actually loads, not copied from a
template, because a content security policy assembled from a template is a policy
that breaks the page.

- `style-src` allows `fonts.googleapis.com` and `font-src` allows
  `fonts.gstatic.com` because the typefaces are loaded from Google. Self hosting
  the fonts would let both of those go, and would close the privacy disclosure in
  the privacy policy at the same time. One job, two problems.
- `'unsafe-inline'` on **script-src** is forced by 14 inline `onclick` handlers on
  the homepage. Moving those to `addEventListener` would let it be dropped, which
  is the single biggest available improvement to this policy and is a real piece
  of work rather than a settings change.
- `'unsafe-inline'` on **style-src** is forced by the inline `<style>` block in
  every page. Both pages are deliberately self contained.
- `form-action 'self'` allows same-origin form targets. The three forms use
  `fetch` to post to `/api/lead` under `connect-src 'self'`.
- `img-src` needs `data:` for the inline SVG favicon.
- `frame-ancestors 'none'` is the clause that does actual work here. It stops the
  site being embedded inside somebody else's page, which is how a brand gets used
  as the front of a phishing flow.
- `upgrade-insecure-requests` is cheap insurance against a future relative URL
  being written as `http://`.

`schema.org` and `instagram.com` appear in the source but need no allowance.
The first is a JSON-LD vocabulary string and the second is a link target. Neither
is a resource the browser fetches.

### After applying

    curl -sI https://jqtenterprises.com/ | grep -iE 'content-security|strict-transport|x-frame|x-content-type|referrer-policy|permissions-policy'

Six lines back means it took. Zero means the rule is saved but not deployed, or
the hostname condition does not match.

### Honest scope

Static pages include three public forms. The Worker checks origin, request
size, rate limits, the honeypot, elapsed time and required fields. Browser
headers complement these checks.

---

## Hostnames

| Host | Serves | Cloudflare |
|---|---|---|
| `jqtenterprises.com` | This repository, via GitHub Pages | Proxied, orange |
| `kept.jqtenterprises.com` | Kept production, on the droplet | **DNS only, grey** |
| `demo.kept.jqtenterprises.com` | The public Kept demo | **DNS only, grey** |

The two Kept hosts must stay grey. Caddy terminates TLS on the droplet and
proxying them breaks its certificate renewal. That is why the header rule above
is scoped to the apex hostname rather than applied zone wide.

---

## Lead capture (the `jqt-lead` Worker)

Three forms post to `/api/lead` on this same origin: the Rowan gate
(`/kept/rowan/`), the walkthrough request (`/kept/walkthrough/`) and the
homepage form (`/#contact`). A Cloudflare Worker on the route
`jqtenterprises.com/api/*` answers them. Every other path still goes to GitHub
Pages untouched.

### Email-only release and recovery

This describes the proposed Worker. Check which revision is deployed first.
Keep the existing site's Worker and public notices paired. If separately
approved to switch that Worker, update both original privacy notices for
inbox-only delivery at the same time. The byjqt.com build does this for its
own pages. Do not run legacy schema setup. No additional token is needed.

For a validated human submission the Worker sends one message to the
restricted NOTIFY destination with the prospect as Reply-To. It returns
200 after the mail binding accepts the message. Acceptance cannot confirm
inbox delivery. The browser holds early submissions with the button disabled until two
seconds have elapsed since form initialization. A filled honeypot or missing,
invalid or short elapsed time returns 400 without sending or showing success.
The per-IP rate limit still applies.

- Rejected send or missing binding returns 503 and logs lead_delivery_failed.
- No acceptance within eight seconds returns 503 and logs lead_delivery_timeout.
  A late delivery may still arrive. Check for duplicates before following up.
- The existing forms offer retry or direct email on failure. No automatic
  resends, persistent queue, owner alerts or recoverable log copy exist.
- Check the deployed revision, error codes, sender domain, verified
  destination, NOTIFY binding, routing status, spam folder and quotas.
  Never paste personal data into diagnostics. Obtain permission before a
  synthetic test. Confirm actual inbox receipt before opening traffic.
- If delivery remains unhealthy, hold activation or use the approved rollback
  for the affected hostname. Preserve original mail routing and inbox history.

For a separately authorized original-site deployment use Wrangler from
`worker/`. For byjqt.com follow `_migration/README.md` instead.

Attribution: `script.js` keeps a first touch per browser for 30 days (UTM tags,
landing page, referring host, time). A new UTM-tagged link starts a new touch.
It is sent with the form and appears in the notification email. Tag every link we send out:

| Channel | Example |
|---|---|
| Promo video | `?utm_source=instagram&utm_medium=social&utm_campaign=kept-promo-01` |
| Briefing | `?utm_source=linkedin&utm_medium=social&utm_campaign=briefing-001` |
| Direct outreach | `?utm_source=email&utm_medium=outreach&utm_campaign=<batch>` |

Untagged visits still carry the referring site, so organic search shows up as
`google.com` with no campaign.
