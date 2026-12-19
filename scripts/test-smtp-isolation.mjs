// Can one PostShiba tenant's SMTP login send as another tenant's domain? Run this before switching
// SMTP logins on for customers. It creates a login for tenant A, tries four sends, then disables it.
//
//   POSTSHIBA_API_KEY=... TEAM_ID=... CLUSTER_ID=... TENANT_A=... DOMAIN_A=a.com DOMAIN_B=b.com \
//   TO=you@gmail.com node scripts/test-smtp-isolation.mjs
//
// DOMAIN_B must be a verified domain of a DIFFERENT tenant. Run it yourself: the key stays with you.
import net from 'node:net'
import tls from 'node:tls'

const need = ['POSTSHIBA_API_KEY', 'TEAM_ID', 'CLUSTER_ID', 'TENANT_A', 'DOMAIN_A', 'DOMAIN_B', 'TO']
const missing = need.filter((k) => !process.env[k])
if (missing.length) {
  console.error(`Set: ${missing.join(', ')}`)
  process.exit(2)
}
const { POSTSHIBA_API_KEY: key, TEAM_ID, CLUSTER_ID, TENANT_A, DOMAIN_A, DOMAIN_B, TO } = process.env
const base = `https://app.postshiba.com/api/v1/teams/${TEAM_ID}/clusters/${CLUSTER_ID}/smtp_credentials`
const api = async (method, url, body) => {
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`)
  return res.status === 204 ? null : res.json()
}

/** A reader for one SMTP socket: each call resolves with the next full reply. */
function replies(socket) {
  let buffer = ''
  let waiting = null
  const flush = () => {
    const m = buffer.match(/^(?:\d{3}-.*\r\n)*(\d{3}) .*\r\n/)
    if (m && waiting) {
      buffer = buffer.slice(m[0].length)
      const done = waiting
      waiting = null
      done({ code: Number(m[1]), text: m[0].trim() })
    }
  }
  socket.on('data', (d) => ((buffer += d), flush()))
  return () => new Promise((resolve, reject) => {
    waiting = resolve
    socket.once('error', reject)
    flush()
  })
}

async function send(login, envelopeFrom, headerFrom) {
  const plain = net.connect(587, 'smtp.postshiba.com')
  let read = replies(plain)
  const say = async (socket, line) => (socket.write(`${line}\r\n`), read())
  await read()
  await say(plain, 'EHLO ogadesk.test')
  await say(plain, 'STARTTLS')
  const secure = tls.connect({ socket: plain, servername: 'smtp.postshiba.com' })
  await new Promise((resolve, reject) => secure.once('secureConnect', resolve).once('error', reject))
  plain.removeAllListeners('data')
  read = replies(secure)
  await say(secure, 'EHLO ogadesk.test')
  const auth = await say(secure, `AUTH PLAIN ${Buffer.from(`\0${login.username}\0${login.password}`).toString('base64')}`)
  if (auth.code !== 235) throw new Error(`login refused: ${auth.text}`)
  let reply = await say(secure, `MAIL FROM:<${envelopeFrom}>`)
  if (reply.code === 250) reply = await say(secure, `RCPT TO:<${TO}>`)
  if (reply.code === 250) reply = await say(secure, 'DATA')
  if (reply.code === 354) reply = await say(secure, `From: <${headerFrom}>\r\nTo: <${TO}>\r\nSubject: isolation test ${envelopeFrom} / ${headerFrom}\r\n\r\ntest\r\n.`)
  secure.end()
  return reply
}

const login = await api('POST', base, { smtp_credential: { tenant_id: TENANT_A } })
try {
  const cases = [
    ['own domain (must be accepted)', `test@${DOMAIN_A}`, `test@${DOMAIN_A}`, true],
    ["other tenant's domain", `test@${DOMAIN_B}`, `test@${DOMAIN_B}`, false],
    ["own envelope, other tenant's From header", `test@${DOMAIN_A}`, `test@${DOMAIN_B}`, false],
    ["other tenant's envelope, own From header", `test@${DOMAIN_B}`, `test@${DOMAIN_A}`, false],
  ]
  let safe = true
  for (const [name, envelope, header, expected] of cases) {
    const reply = await send(login, envelope, header)
    const accepted = reply.code === 250
    if (accepted !== expected) safe = false
    console.log(`${accepted === expected ? 'ok  ' : 'FAIL'} ${name}: ${reply.text}`)
  }
  console.log(safe ? '\nSAFE: safe to switch SMTP logins on. Also check the inbox at TO: only the first test should arrive.' : '\nNOT SAFE: leave SMTP logins off.')
  process.exitCode = safe ? 0 : 1
} finally {
  await api('DELETE', `${base}/${login.id}`)
}
