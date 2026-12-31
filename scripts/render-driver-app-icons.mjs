// Renders the icon of the driver app (Phase 103, plan 103-05). Run from the repo root:
//   node scripts/render-driver-app-icons.mjs
// Art and method are those of scripts/render-driver-icons.mjs (the web cabinet's
// Home Screen icons): scripts/driver-icons/icon.svg, a gold P on navy, drawn by
// headless Chrome and cut to size by sharp. The only outside address is Google
// Fonts, for the Fraunces glyph. Override the browser path with the CHROME env var.
//
// Writes three files into apps/driver/assets:
//   icon.png                 1024x1024, the whole picture on navy, no alpha channel
//                            (Apple refuses an icon with transparency)
//   adaptive-foreground.png  1024x1024, the P alone on a transparent ground at 0.6
//                            scale, so that Android's round mask does not cut it;
//                            app.json supplies the navy ground as a colour
//   notification.png         96x96, the P alone in white on a transparent ground: Android
//                            draws the shape of this picture in the bar at the top
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const OUT_DIR = 'apps/driver/assets'
const SIZE = 1024
const NAVY = '#0F1D2C'
const FONT = '500 320px Fraunces'

if (!existsSync(CHROME)) {
  console.error(`Chrome not found at ${CHROME}; set the CHROME env var`)
  process.exit(1)
}

const iconSvg = readFileSync('scripts/driver-icons/icon.svg', 'utf8')
const GROUND = /^\s*<rect [^>]*fill="#0F1D2C"[^>]*\/>\s*$/m
if (!GROUND.test(iconSvg)) {
  console.error('scripts/driver-icons/icon.svg has no navy ground rectangle: the art changed, adapt this script')
  process.exit(1)
}

const jobs = [
  { name: 'icon.png', svg: iconSvg, scale: 1, alpha: false },
  { name: 'adaptive-foreground.png', svg: iconSvg.replace(GROUND, ''), scale: 0.6, alpha: true },
  { name: 'notification.png', svg: iconSvg.replace(GROUND, ''), scale: 1.5, alpha: true, white: 96 },
]

const HEAD = `<meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@500&display=block" rel="stylesheet">`

function chrome(work, args) {
  return execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--default-background-color=00000000',
      '--virtual-time-budget=8000',
      `--window-size=${SIZE},${SIZE}`,
      `--user-data-dir=${mkdtempSync(join(work, 'profile-'))}`,
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 },
  )
}

mkdirSync(OUT_DIR, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'driver-app-icons-'))

try {
  // Without the font Chrome draws the P in Georgia and says nothing. Ask first.
  const probePath = join(work, 'font-probe.html')
  writeFileSync(
    probePath,
    `<!doctype html><html><head>${HEAD}</head><body><script>
document.fonts.load('${FONT}', 'P').then(
  found => { document.body.setAttribute('data-font', found.length > 0 ? 'loaded' : 'missing') },
  () => { document.body.setAttribute('data-font', 'missing') },
)
</script></body></html>`,
  )
  const dom = chrome(work, ['--dump-dom', `file://${probePath}`])
  if (!dom.includes('data-font="loaded"')) {
    console.error('The Fraunces font did not load (no network?). Nothing was written.')
    process.exit(1)
  }

  for (const { name, svg, scale, alpha, white } of jobs) {
    const sized = svg.replace(/width="\d+" height="\d+"/, `width="${SIZE}" height="${SIZE}"`)
    const html = `<!doctype html><html><head>${HEAD}
<style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden}
svg{display:block}
#art{transform-box:view-box;transform-origin:center;transform:scale(${scale})}
</style></head><body>${sized}</body></html>`
    const htmlPath = join(work, `${name}.html`)
    const shotPath = join(work, `${name}.shot.png`)
    writeFileSync(htmlPath, html)
    chrome(work, [`--screenshot=${shotPath}`, `file://${htmlPath}`])
    // The headless window can be a few px larger than requested: crop to the exact square.
    const cut = sharp(shotPath).extract({ left: 0, top: 0, width: SIZE, height: SIZE })
    const out = join(OUT_DIR, name)
    if (white) {
      // Only the shape counts: every pixel white, as strong as it was drawn.
      const shape = await sharp(await cut.ensureAlpha().png().toBuffer()).resize(white, white).extractChannel('alpha').toBuffer()
      await sharp({ create: { width: white, height: white, channels: 3, background: '#FFFFFF' } })
        .joinChannel(shape)
        .png()
        .toFile(out)
    } else if (alpha) await cut.ensureAlpha().png().toFile(out)
    else await cut.flatten({ background: NAVY }).removeAlpha().png().toFile(out)
    const meta = await sharp(out).metadata()
    const size = white ?? SIZE
    if (meta.width !== size || meta.height !== size || meta.hasAlpha !== alpha) {
      console.error(`${out}: expected ${size}x${size}, alpha ${alpha}; got ${meta.width}x${meta.height}, alpha ${meta.hasAlpha}`)
      process.exit(1)
    }
    console.log(`wrote ${out} (${size}x${size}, ${alpha ? 'with alpha' : 'no alpha'})`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
