import { extractPdfText } from '../src/canekast.pdf';

/** A one-page PDF in Helvetica that draws `lines`; `null` leaves a blank line. */
function buildPdf(lines: Array<string | null>): Buffer {
  const drawn = lines.map((line) => (line === null ? 'T*' : `(${line}) Tj T*`)).join(' ');
  const content = `BT /F1 12 Tf 14 TL 72 720 Td ${drawn} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];

  let file = '%PDF-1.4\n';
  const offsets: string[] = [];
  objects.forEach((object, index) => {
    offsets.push(String(file.length).padStart(10, '0'));
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = file.length;
  const entries = offsets.map((offset) => `${offset} 00000 n \n`).join('');
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

describe('extractPdfText', () => {
  it('keeps one line per line of the document and collapses repeated spaces', async () => {
    const pdf = buildPdf(['Foundry   Operator', 'Chaska, MN', null, 'Pour molten metal safely.']);

    await expect(extractPdfText(pdf)).resolves.toBe(
      'Foundry Operator\nChaska, MN\nPour molten metal safely.',
    );
  });

  it('reads the Buffer that the HTTP client returns without emptying it', async () => {
    const pdf = buildPdf(['Melt Supervisor']);
    const size = pdf.length;

    await extractPdfText(pdf);

    expect(pdf).toHaveLength(size);
    await expect(extractPdfText(pdf)).resolves.toBe('Melt Supervisor');
  });

  it('rejects a file that is not a PDF', async () => {
    await expect(extractPdfText(Buffer.from('<html>Not found</html>'))).rejects.toThrow('Invalid PDF structure');
  });
});
