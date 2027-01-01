# Changelog

## 0.1.0 — 2027-01-01

First public version.

- **Scheduled Cloudflare Worker** that reads the DNS records of one or more zones, every hour by default. It has no web address and no dependencies.
- **Reads only:** it needs a token with Zone → DNS → Read, and makes only GET requests to the Cloudflare API.
- **Emails** when records are deleted, changed or added, with the value before, the value now and how to undo it. They go through SMTP2GO or Cloudflare Email.
- **Dated copies** in a private R2 bucket, made at the start and whenever something changed: a readable Markdown file with steps to restore, the records as JSON, and Cloudflare's own zone file to import.
- **Fewer false alarms:** an answer that isn't complete is an error, not a deletion. A record that was deleted and made again with the same values isn't reported.
- **Warnings wait:** an email that can't be sent goes out in a later run. When the records can't be read twice in a row, you get an email about that, and one when it works again.
- **Records that Cloudflare makes,** such as those of a Worker's custom domain, are marked, with their own way to restore them.
