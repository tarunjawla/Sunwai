import type { Answer } from "@/lib/api";
import type { Say } from "@/lib/language";

const WIDTH = 1080;
const EDGE = 72;
const INK = "#1b1a17";
const MUTED = "#5d5b54";
const STAMP = "#43379c";

/** Only the last four digits: the picture may be forwarded to people the caller doesn't know. */
export const partlyHidden = (phone: string) => `•••••• ${phone.slice(-4)}`;

function rowsOf({ fields: f, department }: Answer, say: Say): [label: string, text: string][] {
  const place = [f.location, f.city, f.pincode].filter(Boolean).join(", ");
  const rows: [string, string | null | undefined][] = [
    [say("समस्या", "Problem"), f.description],
    [say("जगह", "Place"), place],
    [say("आमतौर पर ज़िम्मेदार विभाग", "Usually handled by"), department?.key === "undecided" ? null : department && say(department.hi, department.en)],
    [say("मोबाइल नंबर", "Mobile number"), f.phone && partlyHidden(f.phone)],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/** Draws the filed complaint as a picture people can send or keep. */
export async function drawReceipt(answer: Answer, say: Say): Promise<HTMLCanvasElement> {
  const reference = answer.ticket!.reference;
  const date = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const note = say("यह Sunwai ऐप की रसीद है, सरकारी दस्तावेज़ नहीं।", "This receipt is from the Sunwai app. It is not a government document.");
  const family = getComputedStyle(document.body).fontFamily;
  const font = (weight: number, size: number) => `${weight} ${size}px ${family}`;
  // Canvas doesn't wait for web fonts, and would draw Hindi in a fallback font.
  await Promise.all([400, 500, 600].map((weight) => document.fonts.load(font(weight, 40), "सुनवाई Sunwai")));

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const write = (text: string, x: number, y: number, style: string, color = INK) => {
    ctx.font = style;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  const wrap = (text: string, style: string) => {
    ctx.font = style;
    const lines = [""];
    for (const word of text.split(/\s+/)) {
      const longer = `${lines.at(-1)} ${word}`.trim();
      if (lines.at(-1) && ctx.measureText(longer).width > WIDTH - 2 * EDGE - 96) lines.push(word);
      else lines[lines.length - 1] = longer;
    }
    return lines;
  };

  const rows = rowsOf(answer, say).map(([label, text]) => ({ label, lines: wrap(text, font(500, 46)) }));
  const notes = wrap(note, font(400, 32));
  const rowHeight = (lines: string[]) => 92 + lines.length * 62;
  const paperTop = 176;
  const paperBottom = paperTop + 230 + rows.reduce((sum, row) => sum + rowHeight(row.lines), 0) + 24;
  canvas.width = WIDTH;
  canvas.height = paperBottom + 70 + notes.length * 46 + 40;

  ctx.fillStyle = "#f4f4f1";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawLogo(ctx, EDGE, 62, 1.7);
  write("सुनवाई", EDGE + 100, 116, font(600, 62));
  write("Sunwai", EDGE + 100 + ctx.measureText("सुनवाई").width + 16, 116, font(500, 38));

  // The paper, with its torn bottom edge.
  ctx.beginPath();
  ctx.moveTo(EDGE, paperTop);
  ctx.lineTo(WIDTH - EDGE, paperTop);
  const teeth = 36;
  const step = (WIDTH - 2 * EDGE) / teeth;
  for (let i = 0; i <= teeth; i++) ctx.lineTo(WIDTH - EDGE - i * step, paperBottom + (i % 2 ? 14 : 0));
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  const left = EDGE + 48;
  write(say("शिकायत नंबर", "Complaint number"), left, paperTop + 74, font(400, 34), MUTED);
  write(reference, left, paperTop + 164, font(600, 88));
  drawStamp(ctx, say("Sunwai में दर्ज", "Filed on Sunwai"), date, font);

  let y = paperTop + 220;
  for (const { label, lines } of rows) {
    ctx.strokeStyle = "#d9d8d1";
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(WIDTH - left, y);
    ctx.stroke();
    write(label, left, y + 52, font(400, 32), MUTED);
    lines.forEach((line, i) => write(line, left, y + 108 + i * 62, font(500, 46)));
    y += rowHeight(lines);
  }
  notes.forEach((line, i) => write(line, EDGE, paperBottom + 78 + i * 46, font(400, 32), MUTED));
  return canvas;
}

/** The same drawing as components/Logo.tsx. */
function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  ctx.fillStyle = INK;
  for (const [dx, dy, width, height, radius] of [
    [0, 0, 46, 7, 1.5],
    [4, 4, 6, 18, 3],
    [15, 4, 6, 33, 3],
    [26, 4, 6, 24, 3],
    [37, 4, 6, 12, 3],
  ]) {
    ctx.beginPath();
    ctx.roundRect(x + dx * scale, y + dy * scale, width * scale, height * scale, radius * scale);
    ctx.fill();
  }
}

function drawStamp(ctx: CanvasRenderingContext2D, text: string, date: string, font: (weight: number, size: number) => string) {
  ctx.save();
  ctx.translate(WIDTH - EDGE - 190, 292);
  ctx.rotate((-9 * Math.PI) / 180);
  ctx.textAlign = "center";
  ctx.strokeStyle = STAMP;
  ctx.fillStyle = STAMP;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(-150, -64, 300, 128, 14);
  ctx.stroke();
  ctx.font = font(600, 40);
  ctx.fillText(text, 0, -4);
  ctx.font = font(500, 30);
  ctx.fillText(date, 0, 40);
  ctx.restore();
}

export const toBlob = (canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg") =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be made"))), type, 0.95));

/** A one-page PDF holding the picture, small enough to write by hand instead of adding a library. */
export async function toPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const jpeg = await toBlob(canvas, "image/jpeg");
  const width = 595; // A4 width in points
  const height = Math.round((width * canvas.height) / canvas.width);
  const content = `q ${width} 0 0 ${height} 0 0 cm /Receipt Do Q`;
  const objects: (string | Blob)[][] = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /XObject << /Receipt 5 0 R >> >> >>`],
    [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
    [
      `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`,
      jpeg,
      "\nendstream",
    ],
  ];
  const parts: (string | Blob)[] = ["%PDF-1.4\n"];
  let position = 9;
  const add = (part: string | Blob) => {
    parts.push(part);
    position += typeof part === "string" ? part.length : part.size; // the text is all ASCII
  };
  const starts = objects.map((object, i) => {
    const start = position;
    add(`${i + 1} 0 obj\n`);
    object.forEach(add);
    add("\nendobj\n");
    return start;
  });
  const table = position;
  add(`xref\n0 6\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
