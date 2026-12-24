# OpenCard feedback relay

This Cloudflare Worker accepts bounded feedback from the OpenCard desktop app and creates an issue in a private GitHub repository. It returns an opaque receipt token that the same device can later use to read a minimal status and one official response. The desktop app never receives a GitHub credential or private issue location.

## One-time account setup

1. Create a private GitHub repository named `OpenCard-reports`.
2. Create a GitHub App with webhooks disabled. Grant repository `Issues: Read and write`; GitHub adds `Metadata: Read` automatically.
3. Install the App only on `OpenCard-reports`, then record the App ID and installation ID and generate a private key.
4. In Cloudflare, choose an unused positive integer for the rate-limit `namespace_id` in `wrangler.jsonc` if `61001` is already used by another Worker in the account.
5. Create the `opencard-feedback-receipts` D1 database, set its ID in `wrangler.jsonc`, and apply the checked-in migrations.

The Worker accepts the production Tauri origins and `http://localhost:1420` for local development. Remove the development origin from `ALLOWED_ORIGINS` if remote development submissions are not needed.

## Deploy

From this directory:

```powershell
npm install
npx wrangler login
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_INSTALLATION_ID
npx wrangler secret put GITHUB_PRIVATE_KEY
npx wrangler d1 migrations apply opencard-feedback-receipts --remote
npm run deploy
```

Paste the full generated `.pem` file when Wrangler asks for `GITHUB_PRIVATE_KEY`. Both GitHub's PKCS#1 key format and PKCS#8 are supported. Do not commit the key or put it in an OpenCard environment file.

After deployment, configure the desktop build with the full Worker route:

```text
VITE_OPENCARD_FEEDBACK_ENDPOINT=https://opencard-feedback.reversewizard.site/feedback
```

This value is a public endpoint, not a secret. It can be stored in the release build environment. Until it is set, OpenCard shows the feedback form as unavailable and never pretends a report was sent.

## Local verification

```powershell
npm test
npm run check
```

Submissions and receipt queries share a limit of five Worker requests per minute per edge-observed IP address. One batch query can refresh up to twenty non-closed receipts. The Worker validates payloads before contacting GitHub, rejects diagnostics on suggestions, and never logs report contents or receipt tokens.

An open Issue without a trusted comment appears as received. The newest comment written by a repository owner, member, collaborator, or the configured GitHub App becomes the user-visible answer. Closing the Issue makes it closed. No status labels or comment marker are required.

## QQ bot feedback

`POST /qq` is the QQ bot webhook. Single-chat messages become Issues labelled `qq` in the same private repository, and the bot replies `已收到 #<number>`. Messages are only collected; nothing reads or acts on them automatically.

Before deploying:

```powershell
npx wrangler secret put QQ_BOT_APP_ID
npx wrangler secret put QQ_BOT_CLIENT_SECRET
npx wrangler secret put QQ_SENDER_HASH_SALT
npx wrangler d1 migrations apply opencard-feedback-receipts --remote
```

Then set the callback URL in the QQ bot console to `https://<worker-host>/qq` and subscribe to the group @-message and single-chat message events. Only a salted hash of the sender is stored; group names, nicknames and raw openids are not. Each sender is limited to five messages per minute, and a redelivered event never creates a second Issue.

Messages starting with `/` are commands. `/feature` and `/bug` start a short conversation (state kept for five minutes in `qq_pending`): `/feature` files the next message as a feature request, and `/bug` asks for a description and then a required version (`不知道` is accepted and labelled `no-version`). `/feature <内容>` files straight away and `/bug <内容>` skips the description step. Feedback is private-chat only (groups only receive @ messages, so a multi-step flow would stall); in groups `/feature`, `/bug` and plain text get a short pointer to private chat. `/download` replies with the latest release link, `/tip` with a random app tip, and `/help` lists the commands (without `/feature` and `/bug` in groups). In private chat, plain text without a command still becomes an Issue labelled `qq`. Issues carry the `qq` label plus `feature`, `bug` or `no-version`. Nothing is filed from groups: any non-command message there gets a pointer to private chat.

The Worker can also be built from Git: connect the repository in Cloudflare, set the root directory to `services/feedback-worker`, the deploy command to `npx wrangler deploy`, and the production branch to `main`. Secrets and D1 migrations are not part of the build; set them once as above.
