// Writes public/embed.js from src/lib/forms/embed-script.ts, so Cloudflare serves it as a static
// file without waking the app. Runs before `next dev` and `next build`.
import { writeFileSync } from 'node:fs'
import { EMBED_SCRIPT } from '../src/lib/forms/embed-script.ts'

writeFileSync(new URL('../public/embed.js', import.meta.url), EMBED_SCRIPT)
