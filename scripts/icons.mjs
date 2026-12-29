import sharp from 'sharp'
const src = process.argv[2]
const { data, info } = await sharp(src).toColourspace('srgb').resize(1200).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
// knock out the white that touches the border and the white disc, keeping soft edges
for (let i = 0; i < data.length; i += 4) { const m = Math.min(data[i], data[i + 1], data[i + 2]); if (m > 200) data[i + 3] = Math.round(255 * (255 - m) / 55) }
const logo = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
await logo.clone().resize(480).png({ compressionLevel: 9 }).toFile('public/icons/logo.png')
await sharp(src).toColourspace('srgb').resize(420).flatten({ background: '#fff' }).jpeg({ quality: 88 }).toFile('public/icons/logo-print.jpg')
// app icon: the full, unaltered logo on white
for (const [n, s, pad] of [['icon-192', 192, .1], ['icon-512', 512, .1], ['icon-maskable-512', 512, .2], ['apple-touch-icon', 180, .1], ['icon-1024', 1024, .1]]) {
  const inner = Math.round(s * (1 - 2 * pad))
  const l = await sharp(src).toColourspace('srgb').resize(inner, inner, { fit: 'contain', background: '#fff' }).toBuffer()
  await sharp({ create: { width: s, height: s, channels: 3, background: '#fff' } }).composite([{ input: l, gravity: 'center' }]).png().toFile(`public/icons/${n}.png`)
}
