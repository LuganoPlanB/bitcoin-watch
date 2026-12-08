# Inherited PortWatch material

These are preserved upstream originals, outside all Bitcoin Watch build and hosting discovery paths. They are historical reference, not runnable Bitcoin Watch configuration.

- `workflows/`: all five former Actions workflows, moved out of `.github/workflows/` unchanged. The former deploy references, schedules, writes, Cloudflare project, credentials and IndexNow POST are inactive here. Do not copy these back into the active workflow directory.
- `functions/`: former Cloudflare Pages API functions, moved out of root `functions/` so Pages cannot auto-discover the Lab, live-view RPC or OAuth endpoints. Their original relative imports are preserved; they are not configured services.
- `verification/`: former Google site ownership file. It is not Bitcoin Watch ownership proof and is excluded from output.

Other inherited assets, pages, collectors, server setup tools and SQL remain at their historical paths to preserve source context. None is a Bitcoin Watch build input. The root package has no collector command or SDK dependency. Never serve the repository root as the Bitcoin Watch site; use `npm run preview` for `_site/`.

## Isolation audit

| Inherited capability | Boundary after isolation |
| --- | --- |
| Deals, Lab, mods and scout schedules; automatic data commits | Archived workflows have no Actions triggers; no collector is called by the active workflow |
| Pages deploy and Cloudflare mirror (`portwatch-vi`) | No deployment action, publish credential, destination or reusable deploy in the active workflow |
| `google*.html` and IndexNow ownership key | No wildcard copying; `publish-files.json` permits only generated Bitcoin Watch files |
| `portwatch-vi.xyz`, old GitHub Pages URL and IndexNow POST | Legacy renderer remains outside the new builder import graph; no live sitemap request or search ping |
| Supabase live viewers and Fluxer/Lab authentication, D1 and webhooks | Browser service scripts are not output; root `functions/` is absent |
| Root preview pointing at old pages | Launch configuration uses the `_site/` preview; standard preview binds to loopback |

`.github/workflows/bitcoin-watch.yml` is a new **manual-only verification** recipe for `LuganoPlanB/bitcoin-watch`. It has only `contents: read`, checks out without persistent credentials, runs local tests and builds `_site/`. It does not install dependencies, collect sources, upload/deploy artifacts, write repository data or ping search engines. No repository Actions setting was enabled as part of this change. A release workflow and destination require a separate release decision.
