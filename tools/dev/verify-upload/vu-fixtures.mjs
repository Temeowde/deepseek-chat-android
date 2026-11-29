/*
 * 生成附件上传复现用的夹具文件（本地 fixtures/ 目录），并打印清单。
 * 不依赖第三方库；PDF 手工拼装 xref，PNG 用 zlib 生成合法像素。
 */
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';

const DIR = join(import.meta.dirname, 'fixtures');
mkdirSync(DIR, { recursive: true });

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
/** 生成 width x height 的纯色 RGB PNG */
const makePng = (width, height, rgb = [240, 120, 40]) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const p = row + 1 + x * 3;
      raw[p] = rgb[0];
      raw[p + 1] = rgb[1];
      raw[p + 2] = rgb[2];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

/** 手工拼一个单页 PDF（Helvetica，一行英文文本） */
const makePdf = (text) => {
  const stream = `BT /F1 18 Tf 24 120 Td (${text}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
};

const files = [];
const write = (name, buffer) => {
  const path = join(DIR, name);
  writeFileSync(path, buffer);
  files.push({ name, bytes: statSync(path).size, path });
};

const png = makePng(96, 96);
write('vr-tiny.png', png);
write('vr-zero.png', Buffer.alloc(0));
write('vr-zero.jpg', Buffer.alloc(0));
write('vr-tiny-2.png', makePng(64, 64, [40, 160, 240]));
write('vr-tiny-3.png', makePng(48, 48, [90, 200, 90]));
write('vr-tiny-4.png', makePng(40, 40, [200, 90, 200]));
write('vr-tiny-5.png', makePng(56, 56, [230, 200, 40]));
write('vr-tiny-6.png', makePng(32, 32, [20, 20, 200]));
write('vr-tiny-7.png', makePng(72, 72, [128, 128, 128]));
write('vr-tiny-8.png', makePng(88, 88, [255, 255, 255]));
write('vr-tiny-9.png', makePng(80, 80, [10, 80, 20]));
write('vr-tiny-10.png', makePng(104, 104, [250, 250, 0]));
write('vr-超长中文文件名-附件上传失败复现测试-一二三四五六七八九十😀😀😀😀.png', png);
write('vr-noext', Buffer.from('no extension plain text\n'));
write('vr-note.txt', Buffer.from('VR 文本附件测试 note.txt\n第二行内容。\n'));
write('vr-report.pdf', makePdf('VR PDF HELLO 12345'));
write('vr-old.doc', Buffer.from('not a real word binary, only for extension routing test\n'));
write('vr-30mb.png', Buffer.alloc(30 * 1024 * 1024, 0xa5));
write('vr-65mb.png', Buffer.alloc(65 * 1024 * 1024, 0x5a));

console.log(JSON.stringify(files, null, 2));
