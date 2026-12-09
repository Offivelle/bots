import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isOffice, officeText, unzip } from './readable.ts';

/** A small zip writer (deflate), like the files Word, Excel and PowerPoint save. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const packed = deflateRawSync(data);
    const n = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, n, packed);
    central.push(dir, n);
    offset += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-readable-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const save = (name: string, files: Record<string, string>) => {
  const file = join(dir, name);
  writeFileSync(file, zip(files));
  return file;
};

describe('Office files as text', () => {
  it('reads a Word file: headings, lists, tables and special characters', () => {
    const p = (body: string, style = '') =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${body}</w:t></w:r></w:p>`;
    const file = save('Plan.docx', {
      'word/document.xml': `<?xml version="1.0"?><w:document><w:body>${p('Q4 plan', 'Heading1')}${p('Prices &amp; terms for “Acme”')}<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Call Sara</w:t></w:r></w:p><w:tbl><w:tr><w:tc>${p('Item')}</w:tc><w:tc>${p('Price')}</w:tc></w:tr><w:tr><w:tc>${p('Chair')}</w:tc><w:tc>${p('120')}</w:tc></w:tr></w:tbl><w:p><w:r><w:t>Line</w:t><w:br/><w:t>break</w:t></w:r></w:p></w:body></w:document>`,
    });
    const text = officeText(file, 'Plan.docx');
    expect(text).toContain('# Q4 plan');
    expect(text).toContain('Prices & terms for “Acme”');
    expect(text).toContain('- Call Sara');
    expect(text).toContain('| Item | Price |\n| --- | --- |\n| Chair | 120 |');
    expect(text).toContain('Line\nbreak');
  });

  it('reads an Excel file: every sheet, shared words, numbers and dates', () => {
    const file = save('Prices.xlsx', {
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si><t>Item</t></si><si><r><t>Pri</t></r><r><t>ce</t></r></si><si><t>Desk</t></si></sst>',
      'xl/styles.xml':
        '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Since</t></is></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>249.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" s="1"><v>45931</v></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
    });
    const text = officeText(file, 'Prices.xlsx') ?? '';
    expect(text).toContain('## Sheet: Prices');
    expect(text).toContain('| Item | Price |  | Since |');
    expect(text).toContain('| Desk | 249.5 | TRUE | 2025-10-01 |');
    expect(text).toContain('## Sheet: Empty\n\n(empty)');
  });

  it('reads a PowerPoint file in deck order, with speaker notes', () => {
    const slide = (words: string[]) =>
      `<p:sld><p:cSld><p:spTree>${words.map((w) => `<a:p><a:r><a:t>${w}</a:t></a:r></a:p>`).join('')}</p:spTree></p:cSld></p:sld>`;
    const file = save('Pitch.pptx', {
      'ppt/presentation.xml':
        '<p:presentation><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>',
      'ppt/_rels/presentation.xml.rels':
        '<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/></Relationships>',
      'ppt/slides/slide1.xml': slide(['Thanks']),
      'ppt/slides/slide2.xml': slide(['Offivelle Bots', 'Your AI company']),
      'ppt/slides/_rels/slide2.xml.rels':
        '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      'ppt/notesSlides/notesSlide1.xml': slide(['Smile first', '2']),
    });
    expect(officeText(file, 'Pitch.pptx')).toBe(
      '## Slide 1\n\nOffivelle Bots\nYour AI company\n\nSpeaker notes: Smile first\n\n## Slide 2\n\nThanks',
    );
  });

  it('says plainly when a file is not what its name says, and skips other files', () => {
    const file = join(dir, 'fake.docx');
    writeFileSync(file, 'hello');
    expect(() => officeText(file, 'fake.docx')).toThrow(/not a zip/);
    expect(() => officeText(save('x.docx', { 'a.txt': 'hi' }), 'x.docx')).toThrow(/isn't a Word file/);
    expect(officeText(file, 'notes.txt')).toBeNull();
    expect(isOffice('Report.DOCX')).toBe(true);
    expect(isOffice('photo.jpg')).toBe(false);
  });

  it('refuses a file that unpacks to far more than it says (a zip bomb)', () => {
    const buf = zip({ 'word/document.xml': 'a'.repeat(100_000) });
    // Claim a tiny size: unpacking stops at the claimed size instead of filling memory.
    buf.writeUInt32LE(10, buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
    expect(() => unzip(buf).get('word/document.xml')?.()).toThrow();
  });

  it.skipIf(process.platform !== 'darwin')('reads older formats with macOS textutil', () => {
    const rtf = join(dir, 'memo.rtf');
    writeFileSync(rtf, '{\\rtf1\\ansi Hello from the memo}');
    expect(officeText(rtf, 'memo.rtf')).toBe('Hello from the memo');
    expect(spawnSync('/usr/bin/textutil', ['-help']).error).toBeUndefined();
  });
});
