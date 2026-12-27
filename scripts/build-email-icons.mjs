// Draws the round social icons the email editor's Social block sends (public/email-icons/<network>.png).
// Mail apps do not show SVG, so they are PNGs we host ourselves. One-off: the PNGs are committed.
//
//   npm i simple-icons@13 --prefix <empty temp folder>      (CC0 glyphs; not a dependency of this app)
//   node scripts/build-email-icons.mjs <temp folder>/node_modules/simple-icons
//
// Each icon is a 64 px circle in the network's colour with the glyph in white.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import sharp from 'sharp'

const dir = process.argv[2]
if (!dir) throw new Error('Pass the path of the simple-icons folder.')
const icons = await import(pathToFileURL(join(dir, 'index.mjs')).href)

const NETWORKS = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'Linkedin', youtube: 'Youtube', tiktok: 'Tiktok', whatsapp: 'Whatsapp' }
const out = fileURLToPath(new URL('../public/email-icons/', import.meta.url))
mkdirSync(out, { recursive: true })

const SIZE = 64
const GLYPH = 34 // px the 24 px glyph is drawn at
for (const [network, name] of Object.entries(NETWORKS)) {
  const icon = icons[`si${name}`]
  if (!icon) throw new Error(`No icon for ${network}`)
  const scale = GLYPH / 24
  const offset = (SIZE - GLYPH) / 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}" fill="#${icon.hex}"/><g transform="translate(${offset} ${offset}) scale(${scale})"><path fill="#fff" d="${icon.path}"/></g></svg>`
  writeFileSync(join(out, `${network}.png`), await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer())
  console.log('wrote', network)
}
