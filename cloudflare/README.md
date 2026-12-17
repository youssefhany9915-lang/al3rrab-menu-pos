# AL3RRAB on Cloudflare
- `menu/` (repo root) -> Cloudflare Pages project `al3rrab`, output dir `menu`, no build command. URL: https://al3rrab.pages.dev (if name taken, al3rrab-menu.pages.dev)
- `cloudflare/pos/` -> Workers + D1 POS. Deploy:
  1. `cd cloudflare/pos && bun install`
  2. `npx wrangler login`
  3. `npx wrangler d1 create al3rrab-pos` -> put database_id in wrangler.toml
  4. `npx wrangler d1 migrations apply al3rrab-pos --remote`
  5. `bun run deploy` -> https://al3rrab-pos.<account>.workers.dev
  6. Put that URL in `menu/config.js` (AL3RRAB_POS_URL) and redeploy Pages. Menu orders then appear in POS queue (source=self, unpaid, pickup number).
