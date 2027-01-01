// Sends an email through SMTP2GO, or through Cloudflare Email when there is no SMTP2GO key.
// It returns when the email was accepted for at least one address, and throws otherwise.
const addresses = list => String(list || '').split(',').map(a => a.trim()).filter(Boolean);

function parts(address) {
  const match = /^(.*)<([^<>]+)>$/.exec(address);
  const name = match?.[1].trim().replace(/^"|"$/g, '');
  return name ? {email: match[2].trim(), name} : (match?.[2] || address).trim();
}

export async function sendMail({subject, text}, env, {fetch, log}) {
  const to = addresses(env.ALERT_TO);
  if (!to.length || !env.ALERT_FROM) throw new Error('ALERT_TO and ALERT_FROM are not set');
  if (env.SMTP2GO_API_KEY) {
    const response = await fetch('https://api.smtp2go.com/v3/email/send', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Smtp2go-Api-Key': env.SMTP2GO_API_KEY},
      body: JSON.stringify({sender: env.ALERT_FROM, to, subject, text_body: text, fastaccept: false}),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await response.json().catch(() => ({}))).data;
    if (!response.ok || data?.error || !(data?.succeeded >= 1)) throw new Error(`SMTP2GO answered ${response.status} ${data?.error_code || ''}`.trim());
    if (data.failed > 0) log('error', {event: 'mail_failed_for_some', failed: data.failed});
    return;
  }
  if (env.EMAIL?.send) {
    await env.EMAIL.send({from: parts(env.ALERT_FROM), to: to.map(parts), subject, text});
    return;
  }
  throw new Error('there is no SMTP2GO_API_KEY secret and no EMAIL binding');
}
