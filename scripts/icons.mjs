// Renders the PWA icons and website header mark from web/public/icon.svg (full-bleed artwork).
// The favicon and "any" icons get rounded corners; the maskable icon stays square,
// because the platform applies its own mask.
import fs from 'node:fs/promises';
import sharp from 'sharp';

const src = 'web/public/icon.svg';
const svg = await fs.readFile(src, 'utf8');
const bgRect = /<rect width="512" height="512"[^>]*\/>/;

const rounded = svg.replace('<rect width="512" height="512"', '<rect width="512" height="512" rx="112"');
await fs.writeFile('web/public/favicon.svg', rounded);

// Cropped transparent league badge for the website header.
const brandMark = svg
  .replace('viewBox="0 0 512 512"', 'viewBox="118 64 276 384"')
  .replace(bgRect, '');
await fs.writeFile('web/public/brand-mark.svg', brandMark);

const roundedBuf = Buffer.from(rounded);
const out = (name) => `web/public/${name}`;
await sharp(roundedBuf, { density: 300 }).resize(192, 192).png().toFile(out('icon-192.png'));
await sharp(roundedBuf, { density: 300 }).resize(512, 512).png().toFile(out('icon-512.png'));

// iOS rounds the corners itself and dislikes transparency.
await sharp(Buffer.from(svg), { density: 300 }).resize(180, 180).flatten({ background: '#0c131d' }).png().toFile(out('apple-touch-icon.png'));

// Maskable: full-bleed background, motif shrunk into the central safe zone (80 %).
const motif = await sharp(Buffer.from(svg.replace(bgRect, '')), { density: 300 }).resize(410, 410).png().toBuffer();
const background = await sharp(Buffer.from(svg.replace(/(<rect width="512" height="512"[^>]*\/>)[\s\S]*<\/svg>/, '$1</svg>')), { density: 300 }).resize(512, 512).png().toBuffer();
await sharp(background).composite([{ input: motif, gravity: 'center' }]).png().toFile(out('icon-maskable-512.png'));
