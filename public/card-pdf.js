export function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Keep each JPEG as a Blob so only one decoded card needs to fit in memory.
export async function cardPdf(cards, render) {
  const chunks = [], offsets = [0], pages = [];
  let size = 0;
  function append(part) {
    chunks.push(part);
    // All PDF syntax here is ASCII.
    size += typeof part === 'string' ? part.length : part.size;
  }
  function object(body, stream) {
    const id = offsets.length;
    offsets.push(size);
    append(`${id} 0 obj\n<< ${body}`);
    if (stream) {
      append(` /Length ${stream.size ?? stream.length} >>\nstream\n`);
      append(stream);
      append('\nendstream');
    } else {
      append(' >>');
    }
    append('\nendobj\n');
    return id;
  }

  append('%PDF-1.4\n');
  object('/Type /Catalog /Pages 2 0 R');
  const count = cards.length;
  for (let i = 0; i < count; i++) pages.push(`${5 + 3 * i} 0 R`);
  object(`/Type /Pages /Count ${count} /Kids [${pages.join(' ')}]`);
  for (const [index, card] of cards.entries()) {
    const {width, height, jpeg} = await render(card, index);
    const image = object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
    const w = (432 * width / height).toFixed(3);
    const content = object('', `q ${w} 0 0 432 0 0 cm /Card Do Q`);
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} 432] /Resources << /XObject << /Card ${image} 0 R >> >> /Contents ${content} 0 R`);
  }
  const start = size;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks, {type: 'application/pdf'});
}
