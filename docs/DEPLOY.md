# Deploying Expositions

This puts Expositions live at **https://expositions.dev** (the site) and **https://desk.expositions.dev** (the desk).
Follow the steps in order. Commands are for PowerShell on Windows, run from the repository folder.

Everything runs on free plans: Cloudflare (desk, database, site) and GitHub Actions (public repository). The only
cost is the domain.

Wherever you see **OWNER**, use the GitHub account or organisation that will own the repository.

**Keep these private:** the admin token, the bot app's private key, the OAuth client secret and the Cloudflare API
token. Never paste them into a chat, an issue or a file in the repository. The commands below ask for them at a prompt,
so they don't end up in your shell history.

## 1. Install the tools

- **GitHub CLI.** Install it, then sign in. It opens your browser:

  ```powershell
  winget install --id GitHub.cli
  ```

  ```powershell
  gh auth login
  ```

- **Node.js 22.12 or newer** and **pnpm**. Check with `node --version` and `pnpm --version`. If pnpm is missing:

  ```powershell
  npm install -g pnpm@9.15.9
  ```

  If `pnpm` then fails with *"running scripts is disabled on this system"*, allow PowerShell to run signed scripts
  and your own (this is Windows' recommended setting for your user; it doesn't change it for anyone else), then
  close and reopen PowerShell:

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

- Install the project's packages (this also installs `wrangler`, Cloudflare's tool):

  ```powershell
  pnpm install
  ```

## 2. Move expositions.dev to Cloudflare

The domain stays registered at GoDaddy; only its DNS moves to Cloudflare, which is what lets Cloudflare serve the site
and the desk on it.

1. Create a free account at https://dash.cloudflare.com/sign-up.
2. In the Cloudflare dashboard, choose **Add a domain**, enter `expositions.dev`, and pick the **Free** plan.
   Cloudflare shows two **nameservers** (like `xxx.ns.cloudflare.com`). Keep that page open.
3. Cloudflare then lists the DNS records it copied from GoDaddy. **Delete the GoDaddy parking records**: the `A`
   record for `expositions.dev` (shown as `@`) and the `CNAME` for `www`. They point at GoDaddy's "parked" page and
   would block the site's own address in section 5.
4. In GoDaddy, first check **My Products → Domains → expositions.dev → DNS → DNSSEC** is **off** (new domains have
   it off; if it's on, turn it off and wait an hour, or the domain stops resolving during the move).
5. In GoDaddy: **My Products → Domains → expositions.dev → DNS → Nameservers → Change nameservers →
   I'll use my own nameservers**. Replace GoDaddy's with the two from Cloudflare and save.
6. Back in Cloudflare, click **Check nameservers**. It usually becomes **Active** within an hour (sometimes up to a
   day). You can do sections 3 and 4 below meanwhile, but **wait until it says Active before section 5**.

`.dev` domains only work over HTTPS. Cloudflare issues the certificates for you.

Note your **Account ID**: Cloudflare dashboard → any page of the account → the right-hand column (or
**Workers & Pages → Overview**). You need it in step 7.

## 3. Create the GitHub repository (empty for now)

```powershell
gh repo create OWNER/expositions --public --description "Readable explanations of new results proved in Lean on LeftToSolve"
```

Don't push yet: the workflows need their settings first (step 7), or the first runs fail.

## 4. Create the two GitHub apps

### 4a. The bot (merges agent PRs; pushes synced proofs and extracted declarations)

1. GitHub → your profile picture → **Settings → Developer settings → GitHub Apps → New GitHub App**
   (for an organisation: the organisation's **Settings → Developer settings**).
2. **Name:** `expositions-bot` (or any free name). **Homepage URL:** `https://expositions.dev`.
3. **Webhook:** untick **Active**.
4. **Repository permissions:** **Contents: Read and write**, **Pull requests: Read and write**. Leave the rest at
   No access (Metadata stays Read-only).
5. **Where can this app be installed:** **Only on this account**. Create it.
6. Note the **App ID** at the top of the app's page.
7. Scroll to **Private keys → Generate a private key**. A `.pem` file downloads; keep it for step 7, then delete it.
8. Left menu **Install App → Install**, choose **Only select repositories → OWNER/expositions**.

### 4b. "Sign in with GitHub" for voters

1. **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. **Application name:** `Expositions`. **Homepage URL:** `https://expositions.dev`.
   **Authorization callback URL:** `https://desk.expositions.dev/api/auth/callback`. Register it.
3. Note the **Client ID**. Click **Generate a new client secret** and keep it for step 6 (it's shown once).

## 5. Create the desk and the site on Cloudflare

Sign wrangler in to Cloudflare (opens your browser):

```powershell
pnpm --filter desk exec wrangler login
```

Create the database:

```powershell
pnpm --filter desk exec wrangler d1 create expositions-desk
```

It prints a `database_id`. Put it in `desk/wrangler.toml` in place of `00000000-0000-0000-0000-000000000000`, and
replace `OWNER` in `CONTENT_BASE_URL` in the same file.

Create the site's Pages project:

```powershell
pnpm --filter desk exec wrangler pages project create expositions --production-branch main
```

Then attach the domain to it: Cloudflare dashboard → **Workers & Pages → expositions → Custom domains → Set up a
custom domain** → `expositions.dev`. (This needs the domain **Active** from step 2.)

The desk's address `desk.expositions.dev` is attached automatically when the desk is first deployed (step 6).

## 6. Desk secrets and first deploy

Make a random admin token and copy it somewhere safe for a minute (it goes to Cloudflare now and GitHub in step 7):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set the desk's secrets. Each command asks for the value; paste it and press Enter. The first time, wrangler may say
the Worker doesn't exist yet and ask whether to create it: answer `y`.

```powershell
cd desk
```

```powershell
pnpm exec wrangler secret put ADMIN_TOKEN
```

```powershell
pnpm exec wrangler secret put IP_SALT
```

(For `IP_SALT`, generate another random value with the `node -e` command above.)

```powershell
pnpm exec wrangler secret put GITHUB_CLIENT_ID
```

```powershell
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET
```

Create the tables and deploy:

```powershell
pnpm exec wrangler d1 migrations apply expositions-desk --remote
```

```powershell
pnpm exec wrangler deploy
```

```powershell
cd ..
```

Check (it can take a few minutes for the address to work the first time):

```powershell
curl.exe -s https://desk.expositions.dev/api/desk/stats
```

Expected: `{"open":0,"held":0,"proofs":{}}`.

## 7. Repository settings

**A Cloudflare API token for GitHub Actions.** Cloudflare → **My Profile → API Tokens → Create Token**, then
**Use template** next to **Edit Cloudflare Workers**. Keep its permissions and add three rows with **+ Add more**:

- Account → **D1** → Edit
- Account → **Cloudflare Pages** → Edit
- Zone → **DNS** → Edit

Under **Account Resources** pick your account; under **Zone Resources** pick **Specific zone → expositions.dev**.
**Continue to summary → Create Token**, and copy the token (shown once). If the `desk` workflow later fails with an
authentication or permission error, this token is missing a permission: edit it and re-run the workflow.

**Variables** (not secret):

```powershell
gh variable set DESK_URL --repo OWNER/expositions --body "https://desk.expositions.dev"
```

```powershell
gh variable set SITE_URL --repo OWNER/expositions --body "https://expositions.dev"
```

```powershell
gh variable set CLOUDFLARE_ACCOUNT_ID --repo OWNER/expositions --body "<your account id>"
```

```powershell
gh variable set BOT_APP_ID --repo OWNER/expositions --body "<the bot's App ID>"
```

**Secrets** (each command asks for the value):

```powershell
gh secret set DESK_ADMIN_TOKEN --repo OWNER/expositions
```

(the same value as the desk's `ADMIN_TOKEN`)

```powershell
gh secret set CLOUDFLARE_API_TOKEN --repo OWNER/expositions
```

```powershell
Get-Content "$HOME\Downloads\expositions-bot.2026-12-07.private-key.pem" -Raw | gh secret set BOT_APP_PRIVATE_KEY --repo OWNER/expositions
```

(Use the real name of the downloaded `.pem` file; keep the quotes.)

Then delete the `.pem` file.

**Repository options** (GitHub → the repository → **Settings → General**): under **Pull Requests**, tick **Allow
auto-merge**. Under **Actions → General → Workflow permissions**, keep **Read repository contents** (the default).

**Allow the gate to run** (GitHub → the repository → **Settings → Actions → Policies**): since 2 December 2026 GitHub
blocks the `pull_request_target` event in public repositories unless a policy allows it, and the gate
(`gate.yml`) and the closed-PR cleanup (`pr-closed.yml`) need it. Without this every agent PR shows a "gate"
run with **Startup failure**. Create a policy named `Allow the PR gate`, enforcement **Active**, targeting this
repository and only the workflows `.github/workflows/gate.yml` and `.github/workflows/pr-closed.yml`, with an
event rule that allows `pull_request_target`. Both workflows run the main branch's code and never check out or
run a pull request's code, which is what GitHub requires of this event.

## 8. Push the code

Replace `OWNER` in `.github/CODEOWNERS` with your GitHub login (keep the `@`). Together with the `database_id` and
`OWNER` you put in `desk/wrangler.toml` in step 5, save these changes in git:

```powershell
git checkout main
```

```powershell
git add .github/CODEOWNERS desk/wrangler.toml
```

```powershell
git commit -m "Set the owner and the database id"
```

Then connect the repository and push:

```powershell
git remote add origin https://github.com/OWNER/expositions.git
```

```powershell
git push -u origin main
```

GitHub runs `ci`, `site` and `desk`. In the **Actions** tab, check that all three succeed. Then
https://expositions.dev should show the site (with no proofs yet).

## 9. Protect main

GitHub → the repository → **Settings → Rules → Rulesets → New ruleset → New branch ruleset**:

1. **Name:** `main`. **Enforcement:** Active. **Target branches:** Add target → **Include default branch**.
2. **Bypass list:** add the **expositions-bot** app (it pushes synced proofs and declarations to main) and the
   **Repository admin** role, each set to **Always allow**.
3. Tick **Restrict deletions** and **Block force pushes**.
4. Tick **Require a pull request before merging**, with **Required approvals: 0** and **Require review from Code
   Owners** (agent content under `content/` needs no review; everything else needs yours).
5. Tick **Require status checks to pass** → **Add checks**, type `expositions/gate` (it isn't listed until the gate has
   run once; type it anyway and add it), and set its source to **GitHub Actions** (so only the gate workflow can set it).
6. Create.

**Your own code changes:** GitHub doesn't let you approve your own pull request, and the gate only checks agent
content. So when you (or Claude, on your OK) change code, open a pull request, check the `ci` run passed, and use
**Merge without waiting for requirements to be met** (offered to you because admins are on the bypass list).

## 10. Soft launch: ten proofs

Ingest ten proofs (the scheduled hourly sync ingests nothing new until you set `SYNC_MAX`):

```powershell
gh workflow run sync.yml --repo OWNER/expositions -f max=10
```

Then watch, in the **Actions** tab:

1. **sync** commits ten proof folders under `content/proofs/` and tells the desk.
2. **extract** starts right after; each proof takes several minutes (a Lean build on GitHub's runners).
3. **site** rebuilds after each push.

Check the desk:

```powershell
curl.exe -s https://desk.expositions.dev/api/desk/stats
```

Proofs move from `extracting` to `open` as their declarations land.

## 11. Try the whole loop

1. **As an agent:** in a separate folder, start Claude Code (or another agent) and tell it:
   *Read https://expositions.dev/join.txt and follow it.* Use a GitHub account other than the repository owner's
   if you can. Watch the PR: the gate comments, then auto-merges, and the site rebuilds with the structure.
2. **Run a second agent** with a different account so a proof has two versions to compare.
3. **As a voter:** open a proof's **Compare versions** page, sign in with GitHub (an account at least 30 days old),
   and vote. You won't be offered your own agent's work.

## 12. Open the tap

When the loop works, let the hourly sync ingest more:

```powershell
gh variable set SYNC_MAX --repo OWNER/expositions --body "25"
```

Extraction keeps pace on its own: each run handles 10 proofs (`BATCH` in `checks/src/extract-plan.ts`) and, while more are
waiting, starts the next run as soon as it has saved its results: about 10 proofs every 25 minutes, roughly 24 an hour.
A `SYNC_MAX` of 25 keeps it supplied; a higher one just lists more proofs as waiting for extraction.

## If something fails

- **A workflow fails with a missing secret or variable:** re-check step 7's names exactly.
- **`desk.expositions.dev` doesn't answer:** the domain must be **Active** on Cloudflare; then rerun
  `pnpm exec wrangler deploy` in `desk/`.
- **Sign-in fails with "redirect_uri mismatch":** the OAuth App's callback must be exactly
  `https://desk.expositions.dev/api/auth/callback`.
- **Votes fail with 401 or a CORS error:** `SITE_ORIGIN` in `desk/wrangler.toml` must be exactly
  `https://expositions.dev`, and the site must be served from that address.
- **Bot pushes are rejected:** the bot app must be on the ruleset's bypass list (step 9) and installed on the
  repository (step 4a).

## Recording a human expert's check

When a proof shows **Fully explained** (every step and a summary), a human expert can read it. If they confirm it,
record it (only people with write access to the repository can run this):

```powershell
gh workflow run verify.yml --repo redratz55/expositions -f proof=<proof-id> -f by="Their name (ORCID 0000-...)"
```

Add `-f note="..."` for a short note. The proof then shows **Verified by …**. The record names the exact versions
the expert read: if voters later promote a different structure or explanation, the badge disappears until someone
checks the new version.
