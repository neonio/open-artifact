#!/usr/bin/env node
// Rebuilds slides/language: a right-to-left Arabic slide with an English paragraph, a list and words
// set in their own type, a French slide with an English box, and a slide of pictures (described,
// decorative, not described yet). For trying lang and dir on the stage and in exports, data-words
// across edits, and the Alt text row with Decorative. Then runs the slides check.
//   node test-artifacts/slides/language.gen.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

const cli = path.join(REPO, 'artifact-types', 'slides', 'scripts', 'cli.mjs');
if (!existsSync(cli)) {
  console.error('No slides CLI yet: run npm run build first.');
  process.exit(1);
}
const root = path.join(HERE, 'language');
rmSync(path.join(root, 'project'), { recursive: true, force: true });
rmSync(path.join(root, '_blobs'), { recursive: true, force: true });
mkdirSync(path.join(root, 'project', 'slides'), { recursive: true });

/** A solid PNG of `w`×`h` in one colour. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const scratch = mkdtempSync(path.join(os.tmpdir(), 'slides-language-'));
const files = [
  ['harbour.png', [32, 96, 160]],
  ['texture.png', [220, 200, 160]],
  ['IMG_2041.png', [160, 60, 60]],
].map(([name, colour]) => {
  const file = path.join(scratch, name);
  writeFileSync(file, png(160, 90, colour));
  return file;
});
const upload = spawnSync(process.execPath, [cli, 'upload', root, ...files], { encoding: 'utf8' });
rmSync(scratch, { recursive: true, force: true });
if (upload.status) {
  process.stdout.write(upload.stdout + upload.stderr);
  process.exit(upload.status);
}
const [harbour, texture, camera] = upload.stdout.match(/\/_blob\/[0-9a-f]+/g) ?? [];
if (!camera) {
  console.error(`upload printed no urls:\n${upload.stdout}`);
  process.exit(1);
}

const deck = {
  v: 4,
  title: 'Languages and pictures',
  lists: 'css',
  order: ['arabic', 'french', 'pictures'],
  sections: {},
  faces: {},
  designSystems: [],
  attachments: {},
};

const arabic = `<section id="arabic" lang="ar" dir="rtl" style="padding:128px;background:#fbfbf8;color:#14213d;font-family:'Noto Sans Arabic', system-ui">
  <h1 style="font-size:88px;line-height:1.5">مرحبا <span data-words style="font-family:Georgia;letter-spacing:0px;font-style:normal">بالعالم</span></h1>
  <p lang="en" dir="ltr" style="font-size:36px;line-height:1.5">An English paragraph on a right-to-left slide.</p>
  <ul style="font-size:36px;line-height:1.5"><li>واحد</li><li>اثنان</li></ul>
</section>
`;

const french = `<section id="french" lang="fr" style="padding:128px;background:#14213d;color:#fbfbf8">
  <h2 style="font-size:72px">Bonjour à tous</h2>
  <div lang="en" style="display:flex;flex-direction:column;gap:16px"><p style="font-size:36px">This box is in English.</p></div>
</section>
`;

const pictures = `<section id="pictures" style="padding:128px;background:#fbfbf8;color:#14213d">
  <img src="${harbour}" alt="The harbour at dawn" style="position:absolute;left:128px;top:200px;width:480px;height:270px;object-fit:cover">
  <img src="${texture}" alt="" data-alt="decorative" style="position:absolute;left:720px;top:200px;width:480px;height:270px;object-fit:cover">
  <img src="${camera}" alt="IMG_2041.png" style="position:absolute;left:1312px;top:200px;width:480px;height:270px;object-fit:cover">
  <p style="position:absolute;left:128px;top:560px;width:1600px;font-size:32px">Described · decorative · only a file name</p>
</section>
`;

writeFileSync(path.join(root, 'project', 'deck.json'), JSON.stringify(deck, null, 2) + '\n');
writeFileSync(path.join(root, 'project', 'slides', 'arabic.html'), arabic);
writeFileSync(path.join(root, 'project', 'slides', 'french.html'), french);
writeFileSync(path.join(root, 'project', 'slides', 'pictures.html'), pictures);
const check = spawnSync(process.execPath, [cli, 'check', root], { encoding: 'utf8' });
if (check.status) {
  process.stdout.write(check.stdout + check.stderr);
  process.exit(check.status);
}
console.log(`3 slides in ${path.relative(process.cwd(), root) || '.'}; check passed`);
