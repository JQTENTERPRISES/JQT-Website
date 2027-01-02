# byjqt.com migration

This is a parallel release of the current public website. Keep the existing Pages CNAME, jqt-lead Worker, email routing, Kept application and demo unchanged. No redirects from the old address in this phase.

## Offline verification

From the website root on a reviewed commit with Node 22 or later, run `node _migration/byjqt.mjs`. It reads committed files only. Verify that the page and asset lists still cover the current site. The checks simulate mail acceptance, rejection, an eight-second timeout, retries and rate limiting. The generated privacy pages describe inbox-only delivery. The original Pages notices remain in place until the original Worker is separately migrated.

Run `node _migration/byjqt.mjs ../byjqt-release` to write a new sibling directory. Only its public directory contains static assets. Use the generated wrangler.toml from the release root. Never publish the whole release directory. Rebuild from a reviewed revision for future releases.

## Before routing traffic

1. Confirm approval and the correct Cloudflare account and free plan. Check again for existing records and conflicting routes. Stop on a conflict or a paid requirement.
2. Validate the generated configuration with Wrangler's dry run. Test locally with isolated bindings and outbound delivery disabled. Check every page, nested paths, videos, form validation and the existing demo link. Confirm private configuration and Worker source are inaccessible.
3. Provision only the separate byjqt-web Worker with public routes and previews disabled. Verify the restricted email destination, sender and limiter. No third-party token is required. Before routing traffic, obtain explicit permission for a synthetic submission and confirm inbox receipt. Stop if unverified. See DEPLOY.md for recovery.
4. After review and launch approval, bind only byjqt.com as the Worker custom domain. Record the binding in the release configuration before subsequent deploys, since the initial build has empty routes. Verify HTTPS, static assets, metadata, the sitemap and all page paths on both domains. Require separate approval for any real form submission.
5. Keep www, old-domain redirects and any changes to email or Kept outside this release. Review canonical URLs across both hosts before enabling redirects.

## Rollback

Remove only the new byjqt.com Worker domain binding and verify that any automatically created DNS record was removed. Check the original site, its API route and demo link. Preserve the original DNS, mail settings, Worker, repository and data.
