import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')
const splashDir = resolve(rootDir, 'splash')
mkdirSync(splashDir, { recursive: true })

// Load sharp from sibling FeedingTracker workspace so pain-med-tracker stays dependency-free
const require = createRequire('C:/Users/Ben/orca/workspaces/FeedingTracker/fulmar/package.json')
const sharp = require('sharp')

const iconSvg = readFileSync(resolve(rootDir, 'icon.svg'))
const emblemSvg = readFileSync(resolve(rootDir, 'favicon.svg'))

const monoSvg = Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <clipPath id="mTop"><rect x="0" y="0" width="1024" height="510" /></clipPath>
    <clipPath id="mBot"><rect x="0" y="514" width="1024" height="510" /></clipPath>
  </defs>
  <g transform="rotate(-45 512 512)">
    <rect x="362" y="212" width="300" height="600" rx="150" fill="#FFFFFF" clip-path="url(#mTop)" />
    <rect x="362" y="212" width="300" height="600" rx="150" fill="#FFFFFF" fill-opacity="0.58" clip-path="url(#mBot)" />
  </g>
</svg>
`)

// Opaque full-bleed square app icons
const opaqueIcons = [
  { name: 'apple-touch-icon.png', size: 180 },
  { name: 'icon.png', size: 512 },
  { name: 'icon-192.png', size: 192 },
  { name: 'icon-any-192.png', size: 192 },
  { name: 'icon-maskable-192.png', size: 192 },
  { name: 'icon-512.png', size: 512 },
  { name: 'icon-any-512.png', size: 512 },
  { name: 'icon-maskable-512.png', size: 512 },
]

for (const { name, size } of opaqueIcons) {
  await sharp(iconSvg, { density: 384 })
    .resize(size, size)
    .flatten({ background: '#3E6664' })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(resolve(rootDir, name))
}

// Monochrome icons for Android themed home screen
for (const size of [192, 512]) {
  await sharp(monoSvg, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(resolve(rootDir, `icon-monochrome-${size}.png`))
}

// Squircle browser tab favicons
for (const size of [16, 32, 48, 192]) {
  await sharp(emblemSvg, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(resolve(rootDir, `favicon-${size}.png`))
}

// Write clean PNG-wrapped favicon.ico from favicon-32.png
const png32 = readFileSync(resolve(rootDir, 'favicon-32.png'))
const icoHeader = Buffer.alloc(22)
icoHeader.writeUInt16LE(0, 0) // Reserved
icoHeader.writeUInt16LE(1, 2) // ICO type
icoHeader.writeUInt16LE(1, 4) // 1 image
icoHeader.writeUInt8(32, 6) // width
icoHeader.writeUInt8(32, 7) // height
icoHeader.writeUInt8(0, 8) // colors
icoHeader.writeUInt8(0, 9) // reserved
icoHeader.writeUInt16LE(1, 10) // color planes
icoHeader.writeUInt16LE(32, 12) // bpp
icoHeader.writeUInt32LE(png32.length, 14) // image byte size
icoHeader.writeUInt32LE(22, 18) // image offset
writeFileSync(resolve(rootDir, 'favicon.ico'), Buffer.concat([icoHeader, png32]))

// iOS Light & Dark splash screens
const splashSpecs = [
  { id: '1320x2868', width: 1320, height: 2868 },
  { id: '1290x2796', width: 1290, height: 2796 },
  { id: '1284x2778', width: 1284, height: 2778 },
  { id: '1206x2622', width: 1206, height: 2622 },
  { id: '1179x2556', width: 1179, height: 2556 },
  { id: '1170x2532', width: 1170, height: 2532 },
  { id: '1080x2340', width: 1080, height: 2340 },
  { id: '828x1792', width: 828, height: 1792 },
  { id: '750x1334', width: 750, height: 1334 },
]

const emblemCache = new Map()
async function getEmblem(size) {
  if (!emblemCache.has(size)) {
    const buf = await sharp(emblemSvg, { density: 384 })
      .resize(size, size)
      .png()
      .toBuffer()
    emblemCache.set(size, buf)
  }
  return emblemCache.get(size)
}

for (const spec of splashSpecs) {
  const emblemSize = Math.round(spec.width * 0.185)
  const emblem = await getEmblem(emblemSize)
  const left = Math.round((spec.width - emblemSize) / 2)
  const top = Math.round((spec.height - emblemSize) / 2)

  for (const theme of [
    { key: 'light', bg: '#FAF7F2' },
    { key: 'dark', bg: '#000000' },
  ]) {
    await sharp({
      create: {
        width: spec.width,
        height: spec.height,
        channels: 3,
        background: theme.bg,
      },
    })
      .composite([{ input: emblem, left, top }])
      .png({ compressionLevel: 9, palette: true })
      .toFile(resolve(splashDir, `apple-splash-${spec.id}-${theme.key}.png`))
  }
}

console.log('Generated Soothe icons, favicons, and iOS splash screens.')
