<p align="center">
  <img src="docs/favicon.png" width="72" height="72" alt="">
</p>

<h1 align="center">Meliora DNS Watch</h1>

<p align="center">
  Saves the DNS records of your Cloudflare domains, and sends an email when one changes.<br>
  A scheduled Cloudflare Worker · only reads DNS · private copies with steps to restore · no dependencies.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/meliora-dns-watch"><img src="https://img.shields.io/npm/v/meliora-dns-watch?color=2557b4&label=npm" alt="npm version"></a>
  <a href="https://github.com/melioradev/meliora-dns-watch/actions/workflows/test.yml"><img src="https://github.com/melioradev/meliora-dns-watch/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <img src="https://img.shields.io/badge/dependencies-0-2557b4" alt="No dependencies">
</p>

<p align="center">
  <code>npm install meliora-dns-watch wrangler</code>
</p>

<p align="center">
  <a href="#set-it-up"><strong>Set it up</strong></a> ·
  <a href="#what-it-does-not-see">What it does not see</a> ·
  <a href="#put-a-record-back">Put a record back</a> ·
  <a href="#keep-the-copies-private">Keep the copies private</a> ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src="docs/screenshots/email.png" width="640" alt="An email with the subject “DNS changed on example.com: 1 deleted, 1 changed”. For each record it shows the value before, the value now and how to undo the change. Below are the steps to take if it wasn’t you.">
</p>

---

## What it does

Your DNS records say where your website is and where your email goes. When one is deleted by mistake, or changed by someone who got into your account, the site or the email stops, or goes to somebody else.

This Worker reads your records every hour, and:

- **sends an email when something changed:** which records were deleted, changed or added, what they were before, and how to undo it;
- **saves a dated copy** at the start and after every change, in your own private storage (R2);
- **tells you when it can't read the records** two times in a row, for example because its token expired, and again when it can.

It never changes your DNS. The token it needs can only read, and the code only makes requests that read.

Each copy is three files:

| File | For |
|---|---|
| `2027-01-10T06-17-00Z.md` | Reading: what changed, all records in a table, and the steps to restore them |
| `2027-01-10T06-17-00Z.zone.txt` | Importing: Cloudflare's own export of the zone |
| `2027-01-10T06-17-00Z.json` | Programs: the records exactly as the Cloudflare API gave them |

<p align="center">
  <img src="docs/screenshots/saved-copy.png" width="640" alt="The Markdown file of a saved copy: what changed, a table with every record’s type, name, content, priority, proxy status and TTL, and the steps to put records back.">
</p>

## What it does not see

- **A change at your registrar.** If someone points the domain to other nameservers, or moves it to another owner, the records inside Cloudflare stay the same and you get no email. Protect the account at your registrar too: a strong login with two steps, and the transfer lock on.
- **A change that is undone between two checks.** It looks once an hour, or as often as you set.
- **Other settings in Cloudflare,** such as redirects, Workers routes or Email Routing rules.
- **Its own end.** If the Worker is deleted or its schedule is removed, it can't tell you. Look now and then whether it [still runs](#check-that-it-still-runs).

It tells you about a change afterwards. It doesn't stop or undo one.

## Set it up

You need a Cloudflare account with your domain in it, [R2](https://developers.cloudflare.com/r2/get-started/) switched on, and Node.js 22.19 or later.

**1. Make a folder with the Worker and its settings**

```sh
mkdir dns-watch && cd dns-watch
npm init -y
npm install meliora-dns-watch wrangler
cp node_modules/meliora-dns-watch/template/wrangler.jsonc .
```

**2. Fill in `wrangler.jsonc`**

| Setting | |
|---|---|
| `ZONES` | Your domains with their zone IDs: `{"example.com": "<zone ID>"}`. The dashboard shows the ID on the domain's **Overview** page, in the **API** section. |
| `ALERT_TO` | Who gets the emails, separated by commas. **Use an address at another domain.** If someone changes the mail records of `example.com`, an email to `you@example.com` may never reach you. |
| `ALERT_FROM` | The sender, such as `DNS Watch <dns-watch@example.com>`. Your email service must let you send from it. |
| `crons` | When it runs, in UTC. The default is every hour. |
| `account_id` | Only if your Cloudflare login has more than one account: the ID of the one the Worker goes in. `npx wrangler whoami` lists them. |

**3. Make the token that reads your DNS**

In the Cloudflare dashboard, open your profile's **Settings → API credentials → API tokens** ([direct link](https://dash.cloudflare.com/?to=/:account/settings/profile/api-tokens)). Choose **Create token → Start from scratch → Start with a Zone policy**:

- **Zones:** only the domains in `ZONES`.
- **Permissions:** `DNS`, with `Read`. Nothing else.

Don't reuse a token that can do more. Cloudflare shows the token once; you need it in step 5.

**4. Choose how the email is sent**

- **[SMTP2GO](https://www.smtp2go.com/):** under **Sending → API Keys**, make a key that may only send email. Verify the sender's domain there too.
- **[Cloudflare Email](https://developers.cloudflare.com/email-service/):** take away the two slashes before `"send_email"` in `wrangler.jsonc`. The sender's domain must be set up for it. On the free Workers plan, the receiver must be a [verified destination address](https://developers.cloudflare.com/email-service/configuration/destination-addresses/).

If there is an SMTP2GO key, that one is used.

**5. Make the bucket, put the Worker online and store the secrets**

```sh
npx wrangler login
npx wrangler r2 bucket create dns-watch
npx wrangler deploy
npx wrangler secret put DNS_READ_TOKEN
npx wrangler secret put SMTP2GO_API_KEY    # only for SMTP2GO
```

Wrangler asks for each secret. Never write one into `wrangler.jsonc`.

**6. Wait for the first email**

Within an hour or so you get "DNS watch started for example.com". It shows that the token, the storage and the email all work. If it doesn't come, open the Worker in the dashboard and look at its logs: a run that failed says why.

## Put a record back

The email and the `.md` file say what each record was. If the change wasn't yours, first find out in your account's audit logs who made it. Change that person's password, and remove members and tokens you don't know. Otherwise it may happen again.

**One record:** open the domain in the dashboard, then **DNS → Records → Add record**, and copy the values. For a record that was changed, edit it back.

**Many records:**

1. Open the R2 bucket in the dashboard and download the `.zone.txt` file of the last good copy, in `snapshots/<domain>/`.
2. In a text editor, keep only the lines of the records that are missing.
3. In **DNS → Records**, select **Import and Export** and import the file. Each line says itself whether the record is proxied.

**Records that Cloudflare made:** a record of a Worker's custom domain isn't in the zone file and can't be added under DNS. Add the domain to the Worker again, under **Settings → Domains & Routes**. The copies mark these records.

## Keep the copies private

**A copy shows what Cloudflare hides from visitors: the real address of your server behind each proxied record.** With it, an attacker can go around Cloudflare's protection.

- **Keep the bucket private.** A new R2 bucket is. Don't switch on its public address or connect a domain to it.
- **Treat the emails the same way.** They show the old and the new value of a changed record, and go through your email service.
- **Don't commit a copy** to a public repository.

The Worker helps: it has no web address, and its logs say how many records it read, never what they hold.

## Good to know

### Check that it still runs

In the dashboard, open the Worker, then **Settings**, and select **View events** under **Trigger Events**. It lists the last runs. A run is marked as failed if the records couldn't be read or an email couldn't be sent.

The bucket tells it too: `state/<domain>.json` is written on every run, so its date is the date of the last one.

### Old copies

Nothing is deleted. To tidy up, add a [lifecycle rule](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) for the prefix `snapshots/`. The Worker doesn't need the old copies to compare.

Leave `state/` alone. It holds the records of the last check and the emails that still have to go out. If it is gone, the watch starts again and sends the "started" email.

### What counts as a change

The type, name, content, priority, proxy status, TTL, comment, tags and settings of a record. Its dates and its ID don't count, so a record that was deleted and made again with the same values isn't reported.

An answer from Cloudflare that isn't complete never counts as deleted records. If a run fails, the next one compares with the last check that worked, so a change in between is still found.

### Several domains

Add them all to `ZONES`, and to the token. Each has its own copies and emails.

## Development

```sh
npm ci
npm run check        # syntax check
npm test             # all tests, with a made-up Cloudflare API
npm run screenshots  # the pictures in docs/screenshots/ (once before: npx playwright install chromium)
```

One test builds the Worker from the template with Wrangler and runs it in Cloudflare's own runtime, with a local R2 bucket. No test uses a real account or sends an email.

Something missed or reported wrongly? Please open an [issue](https://github.com/melioradev/meliora-dns-watch/issues), with made-up names and addresses in place of yours.

## License

**MIT with visible attribution:** see [LICENSE](LICENSE).

- You may use, copy, modify and redistribute it, including in commercial products, for free.
- The emails and copies it makes, or a modified version makes, must show **"Made by [Meliora](https://melioranovotech.com)"** (or a translation).
- The unmodified tool already ends each of them with this line. Watching a domain doesn't require any credit on its website.

---

<p align="center">Made by <a href="https://melioranovotech.com">Meliora</a></p>
