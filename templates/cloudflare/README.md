# Hosting on Cloudflare

The Workers Free plan is enough. Without the relay nothing here can be billed: past a daily limit, requests fail until midnight UTC, and the game itself still loads.

1. `npm run build`
2. `npx wrangler dev` runs the whole thing locally, rooms included.
3. `npx wrangler deploy --dry-run` checks the config.
4. `npx wrangler deploy` puts it online. The first time it asks you to sign in.

Switch parts on in `worker.js`.

## Bindings and secrets

| Name | What | Needed for |
|---|---|---|
| `ASSETS` | the built files | always |
| `PARTY` | Durable Object `PartyRoom` | `party` |
| `DESK` | Durable Object `Desk` | `log`, `board`, `relay` |
| `EACH`, `ALL` | rate limits | `relay`; advised for the rest |
| `ORIGINS` | optional variable: other sites that may open a party socket, with commas | a game embedded elsewhere |
| `DESK_KEY` | secret: `npx wrangler secret put DESK_KEY`, a long random text | reading the log, removing a score |

Read the log: `DESK_KEY=... node logs.mjs https://your-game.workers.dev`, or `GET /log?since=0&days=7` with `Authorization: Bearer <key>`.
Remove a score: `curl -X DELETE -H "Authorization: Bearer $DESK_KEY" "https://your-game.workers.dev/board?board=main&name=Name"`.

## Old files after a release

A page that is open during a release still asks for the old version's files. `node keep.mjs https://your-game.workers.dev`, after the build and before the deploy, takes them along for a day.

## The relay can cost money

Most players reach each other directly. Two on mobile data often cannot, and then the relay (Cloudflare TURN) carries their game. Cloudflare's [TURN page](https://developers.cloudflare.com/realtime/turn/) says $0.05 for each GB sent to players, free only together with its SFU. Its [FAQ](https://developers.cloudflare.com/realtime/turn/faq/) speaks of 1,000 GB a month free for both. Count on paying. Leave it off if you must never pay.

To switch it on:

1. Make a TURN key **for this game alone**. The emergency stop deletes it.
2. Set five secrets with `npx wrangler secret put`: `CF_ACCOUNT_ID`, `TURN_KEY_ID`, `TURN_KEY_SECRET` (the key's own token), `TURN_WATCH_TOKEN` (an API token that may read Account Analytics), `TURN_DELETE_TOKEN` (an API token that may edit Realtime keys).
3. Uncomment `triggers` in `wrangler.jsonc` and set `relay: true`, or `relay: { month: 50, day: 5 }` in GB.

What bounds it: nobody gets access from 20 GB in 31 days or 4 GB in a day (`month`, `day`), without a count from the last 12 minutes, or beyond 300 accesses a day and 3,000 in 31 days. At 1.25 times the month or twice the day the key is deleted. All relay traffic of the account counts, other games included. Cloudflare's count comes late, so this is a brake and not an exact ceiling.
