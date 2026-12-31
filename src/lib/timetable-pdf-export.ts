import { jsPDF } from 'jspdf';
import type { GapPlanItem } from '@/lib/study-companion';
import type { ExamTimetable } from '@/lib/timetables';
import {
  buildTimetablePosterLayout,
  buildTimetableTimeLookup,
  fitCardSubjectText,
  formatCommaSubjects,
  MOTIVATIONAL_QUOTES,
  POSTER_FRAME_INSET,
  POSTER_H,
  POSTER_W,
  wrapTextToWidth,
  type PosterCardNode,
  type PosterConnector,
  type PosterPageLayout,
} from '@/lib/timetable-poster-layout';

const FONT_FAMILY_NAME = 'Monday Feelings';
const FONT_URL = '/fonts/MondayFeelings.ttf';
const FONT_STACK = `"${FONT_FAMILY_NAME}", "Comic Sans MS", cursive, sans-serif`;

/** Official Lambda Prep λ glyph path (same source as Fliky & /public/lambda-prep-logo.svg). */
const LAMBDA_GLYPH_PATH =
  'M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z';

let fontLoadPromise: Promise<void> | null = null;

async function ensureMondayFeelingsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  if (!fontLoadPromise) {
    fontLoadPromise = (async () => {
      try {
        const already = [...document.fonts].some(
          (f) => f.family.replace(/['"]/g, '') === FONT_FAMILY_NAME && f.status === 'loaded',
        );
        if (!already && typeof FontFace !== 'undefined') {
          const face = new FontFace(FONT_FAMILY_NAME, `url(${FONT_URL})`);
          const loaded = await face.load();
          document.fonts.add(loaded);
        }
        await Promise.all([
          document.fonts.load(`400 32px "${FONT_FAMILY_NAME}"`),
          document.fonts.load('700 28px "DM Sans"'),
        ]);
        await document.fonts.ready;
      } catch {
        // Fallback cursive font still renders cleanly if offline/unblocked error occurs.
      }
    })();
  }
  await fontLoadPromise;
}

const NUMERIC_FONT_STACK = '"DM Sans", "Manrope", system-ui, -apple-system, sans-serif';

interface TextRun {
  text: string;
  isAlpha: boolean;
}

/**
 * `MondayFeelings.ttf` maps digits and punctuation to empty blank outlines.
 * Splitting into A-Z/a-z runs (true Monday Feelings) and digit/punctuation runs
 * (optical-weight rounded DM Sans) keeps every date, time, badge, and quote crisp!
 */
function splitHandRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const regex = /([A-Za-z]+|[^A-Za-z]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const chunk = match[0];
    if (!chunk) continue;
    runs.push({ text: chunk, isAlpha: /^[A-Za-z]+$/.test(chunk) });
  }
  return runs;
}

function setRunFont(ctx: CanvasRenderingContext2D, sizePx: number, isAlpha: boolean) {
  if (isAlpha) {
    ctx.font = `400 ${sizePx}px ${FONT_STACK}`;
  } else {
    // Slightly compact bold rounded digits/symbols match Monday Feelings' playful weight & baseline
    ctx.font = `700 ${(sizePx * 0.88).toFixed(2)}px ${NUMERIC_FONT_STACK}`;
  }
}

function measureHandText(ctx: CanvasRenderingContext2D, text: string, sizePx: number): number {
  let width = 0;
  for (const run of splitHandRuns(text)) {
    setRunFont(ctx, sizePx, run.isAlpha);
    width += ctx.measureText(run.text).width;
  }
  return width;
}

/** Draws mixed Monday Feelings letters + crisp rounded digits/punctuation seamlessly. */
function drawPopText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  color: string,
  align: CanvasTextAlign = 'left',
  strokeWidth = 0.6,
) {
  const runs = splitHandRuns(text);
  const totalW = measureHandText(ctx, text, sizePx);
  let cursorX = align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const run of runs) {
    setRunFont(ctx, sizePx, run.isAlpha);
    const runStroke = run.isAlpha ? strokeWidth : Math.min(strokeWidth * 0.35, 0.25);
    const runY = run.isAlpha ? y : y - sizePx * 0.02;
    if (runStroke > 0) {
      ctx.lineWidth = runStroke;
      ctx.strokeText(run.text, cursorX, runY);
    }
    ctx.fillText(run.text, cursorX, runY);
    cursorX += ctx.measureText(run.text).width;
  }

  ctx.restore();
}

function traceRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  sizePx: number,
): string[] {
  return wrapTextToWidth(text, maxWidth, sizePx, (segment, fs) => measureHandText(ctx, segment, fs));
}

// ---------------------------------------------------------------------------
// Hand-drawn vector doodles & stationery ornaments
// ---------------------------------------------------------------------------

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  stroke?: string,
) {
  ctx.save();
  ctx.beginPath();
  const inner = r * 0.28;
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + inner * 0.3, cy - inner * 0.3, cx + r, cy);
  ctx.quadraticCurveTo(cx + inner * 0.3, cy + inner * 0.3, cx, cy + r);
  ctx.quadraticCurveTo(cx - inner * 0.3, cy + inner * 0.3, cx - r, cy);
  ctx.quadraticCurveTo(cx - inner * 0.3, cy - inner * 0.3, cx, cy - r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  fill: string,
  stroke?: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, size * 0.45);
  ctx.bezierCurveTo(-size * 0.95, -size * 0.15, -size * 0.55, -size * 0.95, 0, -size * 0.32);
  ctx.bezierCurveTo(size * 0.55, -size * 0.95, size * 0.95, -size * 0.15, 0, size * 0.45);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function drawTinyStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  fill: string,
  stroke?: string,
  rotRad = 0,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : outerR * 0.44;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const px = Math.cos(angle) * r;
    const py = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

function drawCloudDoodle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  fill = '#FFFFFF',
  stroke = '#B9C8E4',
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(-26, 10);
  ctx.bezierCurveTo(-36, 10, -36, -6, -22, -8);
  ctx.bezierCurveTo(-20, -22, 0, -24, 6, -12);
  ctx.bezierCurveTo(18, -22, 34, -10, 28, 2);
  ctx.bezierCurveTo(36, 4, 34, 14, 22, 14);
  ctx.lineTo(-22, 14);
  ctx.quadraticCurveTo(-26, 14, -26, 10);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.restore();
}

function drawPaperPlane(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, rotRad = -0.22) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);

  // Cute dashed flight trail behind
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-14, 6);
  ctx.bezierCurveTo(-40, 20, -68, -6, -98, 12);
  ctx.strokeStyle = '#93B7E8';
  ctx.lineWidth = 2.4;
  ctx.setLineDash([5, 6]);
  ctx.stroke();
  ctx.restore();

  // Body
  ctx.beginPath();
  ctx.moveTo(28, -4);
  ctx.lineTo(-20, -14);
  ctx.lineTo(-8, 2);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#6D9AD8';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(28, -4);
  ctx.lineTo(-8, 2);
  ctx.lineTo(-10, 14);
  ctx.closePath();
  ctx.fillStyle = '#DCEBFF';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(28, -4);
  ctx.lineTo(-2, 10);
  ctx.lineTo(-10, 14);
  ctx.closePath();
  ctx.fillStyle = '#F2F8FF';
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawPencilDoodle(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, rotRad = 0.45) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);

  // Eraser
  traceRoundRect(ctx, -32, -8, 12, 16, 4);
  ctx.fillStyle = '#F9B7CC';
  ctx.fill();
  ctx.strokeStyle = '#C96E8E';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Ferrule
  ctx.fillStyle = '#E6ECF5';
  ctx.fillRect(-20, -8, 7, 16);
  ctx.strokeStyle = '#8FA0B8';
  ctx.strokeRect(-20, -8, 7, 16);

  // Pencil shaft
  ctx.fillStyle = '#FFE4A3';
  ctx.fillRect(-13, -8, 38, 16);
  ctx.strokeStyle = '#C99A3B';
  ctx.strokeRect(-13, -8, 38, 16);
  ctx.beginPath();
  ctx.moveTo(-13, -2);
  ctx.lineTo(25, -2);
  ctx.moveTo(-13, 3);
  ctx.lineTo(25, 3);
  ctx.strokeStyle = 'rgba(201, 154, 59, 0.35)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Tip
  ctx.beginPath();
  ctx.moveTo(25, -8);
  ctx.lineTo(39, 0);
  ctx.lineTo(25, 8);
  ctx.closePath();
  ctx.fillStyle = '#F8DEC0';
  ctx.fill();
  ctx.strokeStyle = '#B88450';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(34, -3);
  ctx.lineTo(39, 0);
  ctx.lineTo(34, 3);
  ctx.closePath();
  ctx.fillStyle = '#4B5563';
  ctx.fill();

  ctx.restore();
}

function drawCoffeeMugDoodle(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Handle
  ctx.beginPath();
  ctx.arc(17, 2, 8, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.strokeStyle = '#D1879E';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Mug body
  traceRoundRect(ctx, -18, -12, 34, 30, 8);
  const grad = ctx.createLinearGradient(0, -12, 0, 18);
  grad.addColorStop(0, '#FFF6F9');
  grad.addColorStop(1, '#FFE0EA');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#D1879E';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Tiny heart on mug
  drawHeart(ctx, -1, 4, 6.5, '#F48FB1');

  // Steam curls
  ctx.strokeStyle = '#C9A8B6';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  for (const sx of [-9, -1, 7]) {
    ctx.beginPath();
    ctx.moveTo(sx, -17);
    ctx.bezierCurveTo(sx - 5, -23, sx + 5, -27, sx - 1, -33);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBookDoodle(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, rotRad = -0.14) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);

  // Cover
  traceRoundRect(ctx, -28, -16, 56, 32, 6);
  ctx.fillStyle = '#CFEBD9';
  ctx.fill();
  ctx.strokeStyle = '#5CA885';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Left & right pages
  ctx.fillStyle = '#FFFDF9';
  traceRoundRect(ctx, -24, -13, 23, 26, 3);
  ctx.fill();
  ctx.stroke();
  traceRoundRect(ctx, 1, -13, 23, 26, 3);
  ctx.fill();
  ctx.stroke();

  // Tiny doodle lines on pages
  ctx.strokeStyle = '#A8C9B8';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (const ly of [-6, 0, 6]) {
    ctx.beginPath();
    ctx.moveTo(-19, ly);
    ctx.lineTo(-6, ly);
    ctx.moveTo(6, ly);
    ctx.lineTo(19, ly);
    ctx.stroke();
  }

  ctx.restore();
}

function drawWashiTape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  const halfW = w / 2;
  const halfH = h / 2;
  const teeth = 4;
  ctx.beginPath();
  ctx.moveTo(-halfW, -halfH);
  ctx.lineTo(halfW, -halfH);
  // Subtle serrated right edge
  for (let i = 0; i < teeth; i += 1) {
    const y1 = -halfH + ((i + 0.5) * h) / teeth;
    const y2 = -halfH + ((i + 1) * h) / teeth;
    ctx.lineTo(halfW - 3.5, y1);
    ctx.lineTo(halfW, y2);
  }
  ctx.lineTo(-halfW, halfH);
  // Subtle serrated left edge
  for (let i = teeth - 1; i >= 0; i -= 1) {
    const y1 = -halfH + ((i + 0.5) * h) / teeth;
    const y2 = -halfH + (i * h) / teeth;
    ctx.lineTo(-halfW + 3.5, y1);
    ctx.lineTo(-halfW, y2);
  }
  ctx.closePath();

  ctx.fillStyle = color;
  ctx.fill();

  // Faint diagonal paper stripes on tape
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.42)';
  ctx.lineWidth = 3;
  for (let sx = -halfW - h; sx < halfW + h; sx += 12) {
    ctx.beginPath();
    ctx.moveTo(sx, -halfH);
    ctx.lineTo(sx + h * 0.7, halfH);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

function drawLeafSprig(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, rotRad: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);

  ctx.strokeStyle = '#7DC2A3';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-20, 12);
  ctx.quadraticCurveTo(0, -4, 20, -14);
  ctx.stroke();

  const leaves: Array<[number, number, number]> = [
    [-8, 2, -0.8],
    [0, -4, 0.3],
    [8, -8, -0.5],
    [14, -11, 0.5],
  ];
  for (const [lx, ly, ang] of leaves) {
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(0, -6, 4.5, 8.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(155, 224, 194, 0.65)';
    ctx.fill();
    ctx.strokeStyle = '#6BB896';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

/** Draws the official adorable Fliky mascot with sparkling eyes & rosy cheeks. */
function drawFlikyMascot(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  const scale = size / 184;
  ctx.scale(scale, scale);

  // Soft white sticker halo shadow so Fliky pops right off the pastel wall poster
  ctx.save();
  ctx.shadowColor = 'rgba(0, 102, 255, 0.20)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;

  // Soft pastel circular sticker backing
  ctx.beginPath();
  ctx.arc(92, 92, 82, 0, Math.PI * 2);
  const bg = ctx.createLinearGradient(20, 20, 160, 165);
  bg.addColorStop(0, '#FFFFFF');
  bg.addColorStop(1, '#EBF5FF');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(92, 92, 82, 0, Math.PI * 2);
  ctx.strokeStyle = '#8BC0F7';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([8, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Official λ glyph centered inside sticker
  if (typeof Path2D !== 'undefined') {
    ctx.save();
    ctx.translate(92, 96);
    ctx.scale(0.76, 0.76);
    ctx.translate(-90, -95);

    const lambdaPath = new Path2D(LAMBDA_GLYPH_PATH);
    const grad = ctx.createLinearGradient(12, 12, 165, 175);
    grad.addColorStop(0, '#00C8FF');
    grad.addColorStop(0.5, '#0066FF');
    grad.addColorStop(1, '#0042D6');
    ctx.fillStyle = grad;
    ctx.fill(lambdaPath);

    // Expressive eyes
    const eyes: Array<[number, number, number, number]> = [
      [72, 68, 16.5, 18.5],
      [108, 63, 15.5, 17.5],
    ];
    for (const [ex, ey, rx, ry] of eyes) {
      ctx.beginPath();
      ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#003CD2';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Happy upward-gazing pupils looking at the motivational quote!
      ctx.beginPath();
      ctx.arc(ex + 3.8, ey - 2.2, rx * 0.48, 0, Math.PI * 2);
      ctx.fillStyle = '#0F172A';
      ctx.fill();

      // Bright sparkling catchlight
      ctx.beginPath();
      ctx.arc(ex + 6.4, ey - 5.4, rx * 0.19, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + 1.8, ey + 1.5, rx * 0.09, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }

    // Sweet rosy blush cheeks
    ctx.fillStyle = 'rgba(255, 128, 171, 0.52)';
    ctx.beginPath();
    ctx.ellipse(57, 90, 9.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(121, 84, 9.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cheerful little smile arc between cheeks
    ctx.beginPath();
    ctx.arc(90, 90, 10, 0.25, Math.PI - 0.35);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.restore();
  }

  // Little sparkles orbiting Fliky
  drawSparkle(ctx, 22, 28, 11, '#FFD166', '#E09F1F');
  drawHeart(ctx, 162, 34, 9.5, '#FF99B8');
  drawTinyStar(ctx, 168, 146, 8.5, '#A7F3D0', '#4EA885', 0.3);

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Page background, border frame, header & footer
// ---------------------------------------------------------------------------

function drawPosterBackground(ctx: CanvasRenderingContext2D, pageIndex: number) {
  // Soft warm pastel paper base wash
  const bg = ctx.createLinearGradient(0, 0, POSTER_W, POSTER_H);
  bg.addColorStop(0, '#FFF9F3');
  bg.addColorStop(0.35, '#FFF4FA');
  bg.addColorStop(0.7, '#F2F8FF');
  bg.addColorStop(1, '#F3FCF7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  // Soft watercolor pastel blooms tucked in corners and sides
  const blooms: Array<[number, number, number, string]> = pageIndex % 2 === 0
    ? [
        [140, 150, 320, 'rgba(255, 206, 226, 0.34)'],
        [1110, 180, 330, 'rgba(186, 226, 255, 0.34)'],
        [160, 920, 290, 'rgba(218, 202, 255, 0.25)'],
        [1120, 1020, 310, 'rgba(184, 240, 219, 0.28)'],
        [200, 1580, 320, 'rgba(255, 228, 178, 0.30)'],
        [1060, 1610, 320, 'rgba(255, 198, 222, 0.28)'],
      ]
    : [
        [180, 190, 320, 'rgba(186, 226, 255, 0.34)'],
        [1090, 170, 310, 'rgba(218, 202, 255, 0.30)'],
        [130, 980, 300, 'rgba(184, 240, 219, 0.28)'],
        [1110, 940, 300, 'rgba(255, 216, 186, 0.28)'],
        [210, 1600, 320, 'rgba(255, 198, 222, 0.28)'],
        [1080, 1580, 320, 'rgba(255, 236, 178, 0.30)'],
      ];

  for (const [bx, by, br, color] of blooms) {
    const rg = ctx.createRadialGradient(bx, by, 10, bx, by, br);
    rg.addColorStop(0, color);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle cozy dot-grid bullet-journal pattern
  ctx.fillStyle = 'rgba(155, 166, 192, 0.19)';
  const step = 30;
  for (let gx = 54; gx < POSTER_W - 44; gx += step) {
    for (let gy = 54; gy < POSTER_H - 44; gy += step) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Double handmade dotted wall-poster border frame
  const ins = POSTER_FRAME_INSET;
  ctx.save();
  traceRoundRect(ctx, ins, ins, POSTER_W - ins * 2, POSTER_H - ins * 2, 34);
  ctx.strokeStyle = 'rgba(162, 178, 218, 0.72)';
  ctx.lineWidth = 3.2;
  ctx.setLineDash([10, 9]);
  ctx.lineCap = 'round';
  ctx.stroke();

  traceRoundRect(ctx, ins + 11, ins + 11, POSTER_W - (ins + 11) * 2, POSTER_H - (ins + 11) * 2, 26);
  ctx.strokeStyle = 'rgba(232, 178, 206, 0.56)';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([3, 9]);
  ctx.stroke();
  ctx.restore();

  // Cute corner doodles sitting gracefully along the poster frame
  drawSparkle(ctx, ins + 26, ins + 26, 11, '#FFE08A', '#D9A734');
  drawHeart(ctx, POSTER_W - ins - 28, ins + 26, 9, '#F9A8C9');
  drawTinyStar(ctx, ins + 28, POSTER_H - ins - 28, 9, '#B6EBD4', '#5CA885', -0.2);
  drawSparkle(ctx, POSTER_W - ins - 26, POSTER_H - ins - 28, 10, '#CBB8FF', '#856CD6');
}

function drawPosterHeader(
  ctx: CanvasRenderingContext2D,
  timetable: ExamTimetable,
  totalPapers: number,
  layout: PosterPageLayout,
) {
  if (layout.isFirstPage) {
    const bx = 132;
    const by = 82;
    const bw = POSTER_W - bx * 2;
    const bh = 152;

    // Gentle shadow
    ctx.save();
    ctx.shadowColor = 'rgba(130, 148, 198, 0.16)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    traceRoundRect(ctx, bx, by, bw, bh, 30);
    const hg = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    hg.addColorStop(0, '#FFFFFF');
    hg.addColorStop(0.5, '#FFF8FD');
    hg.addColorStop(1, '#F3F9FF');
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.restore();

    // Dotted pastel border
    ctx.save();
    traceRoundRect(ctx, bx, by, bw, bh, 30);
    ctx.strokeStyle = '#9BB8EC';
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 7]);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // Two adorable angled washi tape strips pinning the header banner
    drawWashiTape(ctx, bx + 54, by + 2, 108, 28, -0.32, 'rgba(255, 196, 218, 0.72)');
    drawWashiTape(ctx, bx + bw - 54, by + 2, 108, 28, 0.28, 'rgba(176, 224, 255, 0.72)');

    // Flanking handmade doodles
    drawPaperPlane(ctx, bx - 44, by + 56, 0.85, -0.18);
    drawCloudDoodle(ctx, bx - 40, by + 124, 0.72, '#FFFFFF', '#C4D2EE');
    drawPencilDoodle(ctx, bx + bw + 44, by + 48, 0.78, 0.55);
    drawBookDoodle(ctx, bx + bw + 42, by + 124, 0.76, -0.12);

    // Little sparkles inside banner
    drawSparkle(ctx, bx + 48, by + 64, 10, '#FFD479', '#D6A030');
    drawHeart(ctx, bx + 78, by + 94, 8, '#FFA6C4');
    drawTinyStar(ctx, bx + bw - 52, by + 60, 9.5, '#B8EED8', '#56A684', 0.25);
    drawSparkle(ctx, bx + bw - 82, by + 102, 8.5, '#CBB6FF', '#8165D4');

    // Highlighter swipe behind title
    const titleText = `${timetable.board} 2027 Exam Roadmap`;
    const titleSize = 54;
    const tw = measureHandText(ctx, titleText, titleSize);
    ctx.save();
    traceRoundRect(ctx, POSTER_W / 2 - tw / 2 - 14, by + 56, tw + 28, 26, 12);
    const hl = ctx.createLinearGradient(POSTER_W / 2 - tw / 2, 0, POSTER_W / 2 + tw / 2, 0);
    hl.addColorStop(0, 'rgba(255, 206, 226, 0.60)');
    hl.addColorStop(0.5, 'rgba(255, 238, 174, 0.60)');
    hl.addColorStop(1, 'rgba(186, 226, 255, 0.60)');
    ctx.fillStyle = hl;
    ctx.fill();
    ctx.restore();

    // Big joyful title in Monday Feelings + crisp rounded digits
    ctx.textBaseline = 'middle';
    drawPopText(ctx, titleText, POSTER_W / 2, by + 60, titleSize, '#2B3A67', 'center', 1.0);

    // Cute subtitle ribbon
    const subText = `Class ${timetable.grade}  ·  ${timetable.examWindow}  ·  ${totalPapers} ${totalPapers === 1 ? 'paper' : 'papers'} to conquer!`;
    drawPopText(ctx, subText, POSTER_W / 2, by + 112, 23, '#6A759E', 'center', 0.3);

    // Tiny decorative eyebrow tag at very top center
    const tagText = 'my study wall poster';
    const tagW = measureHandText(ctx, tagText, 18) + 34;
    traceRoundRect(ctx, POSTER_W / 2 - tagW / 2, by - 16, tagW, 30, 15);
    ctx.fillStyle = '#FFF0F6';
    ctx.fill();
    ctx.strokeStyle = '#EFA3C2';
    ctx.lineWidth = 2;
    ctx.stroke();
    drawPopText(ctx, tagText, POSTER_W / 2, by - 0.5, 18, '#A9416B', 'center', 0.25);

    ctx.textBaseline = 'alphabetic';
  } else {
    // Compact continuation header on Page 2+
    const bx = 180;
    const by = 68;
    const bw = POSTER_W - bx * 2;
    const bh = 74;

    traceRoundRect(ctx, bx, by, bw, bh, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = '#9BB8EC';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.restore();

    drawWashiTape(ctx, bx + 44, by + 2, 74, 22, -0.25, 'rgba(186, 226, 255, 0.7)');
    drawWashiTape(ctx, bx + bw - 44, by + 2, 74, 22, 0.25, 'rgba(255, 206, 226, 0.7)');

    ctx.textBaseline = 'middle';
    drawPopText(
      ctx,
      `${timetable.board} 2027 Roadmap  ·  Page ${layout.pageIndex + 1} of ${layout.totalPages}`,
      POSTER_W / 2,
      by + bh / 2 + 1,
      30,
      '#2B3A67',
      'center',
      0.65,
    );
    ctx.textBaseline = 'alphabetic';
  }
}

function drawConnectorPath(ctx: CanvasRenderingContext2D, conn: PosterConnector) {
  ctx.save();

  // Soft wide pastel ribbon underneath
  ctx.beginPath();
  ctx.moveTo(conn.x1, conn.y1);
  ctx.bezierCurveTo(conn.cx1, conn.cy1, conn.cx2, conn.cy2, conn.x2, conn.y2);
  ctx.strokeStyle = conn.isTight
    ? 'rgba(255, 192, 209, 0.55)'
    : conn.isCaution
      ? 'rgba(255, 228, 152, 0.55)'
      : 'rgba(186, 214, 255, 0.45)';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Cordial hand-drawn dotted line on top
  ctx.beginPath();
  ctx.moveTo(conn.x1, conn.y1);
  ctx.bezierCurveTo(conn.cx1, conn.cy1, conn.cx2, conn.cy2, conn.x2, conn.y2);
  ctx.strokeStyle = conn.accentColor;
  ctx.lineWidth = 3.2;
  ctx.setLineDash([8, 8]);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.setLineDash([]);

  // Start bead dot
  ctx.beginPath();
  ctx.arc(conn.x1, conn.y1, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = conn.accentColor;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // Cute tiny arrowhead pointing into the next exam date card
  ctx.save();
  ctx.translate(conn.x2, conn.y2);
  ctx.rotate(conn.endAngleRad);
  ctx.beginPath();
  ctx.moveTo(2, 0);
  ctx.lineTo(-12, -8);
  ctx.lineTo(-8, 0);
  ctx.lineTo(-12, 8);
  ctx.closePath();
  ctx.fillStyle = conn.accentColor;
  ctx.fill();
  ctx.restore();

  // Floating pastel gap-day pill sitting squarely on the open connector midpoint
  const pillFontSize = conn.kind === 'vertical-turn' ? 16 : 17.5;
  const tw = measureHandText(ctx, conn.label, pillFontSize);
  const pw = Math.max(conn.kind === 'vertical-turn' ? 70 : 78, tw + 24);
  const ph = conn.kind === 'vertical-turn' ? 26 : 30;
  const px = conn.labelX - pw / 2;
  const py = conn.labelY - ph / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(110, 125, 165, 0.14)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  traceRoundRect(ctx, px, py, pw, ph, ph / 2);
  ctx.fillStyle = conn.bgColor;
  ctx.fill();
  ctx.restore();

  ctx.save();
  traceRoundRect(ctx, px, py, pw, ph, ph / 2);
  ctx.strokeStyle = conn.borderColor;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.restore();

  ctx.textBaseline = 'middle';
  drawPopText(ctx, conn.label, conn.labelX, conn.labelY + 0.5, pillFontSize, conn.accentColor, 'center', 0.3);
  ctx.textBaseline = 'alphabetic';

  ctx.restore();
}

function drawContinuationTag(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  arrowDir?: 'right' | 'left',
) {
  ctx.save();
  const tw = measureHandText(ctx, text, 19);
  const arrowExtra = arrowDir ? 22 : 0;
  const pw = tw + 36 + arrowExtra;
  const ph = 34;
  traceRoundRect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, 17);
  ctx.fillStyle = '#FFF5FA';
  ctx.fill();
  ctx.strokeStyle = '#E89DBE';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([5, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textBaseline = 'middle';
  const textX = arrowDir === 'right' ? cx - 9 : arrowDir === 'left' ? cx + 9 : cx;
  drawPopText(ctx, text, textX, cy + 1, 19, '#9E3E69', 'center', 0.3);

  if (arrowDir === 'right') {
    const ax = cx + tw / 2 + 4;
    ctx.strokeStyle = '#9E3E69';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ax - 6, cy + 1);
    ctx.lineTo(ax + 6, cy + 1);
    ctx.moveTo(ax + 1, cy - 4);
    ctx.lineTo(ax + 6, cy + 1);
    ctx.lineTo(ax + 1, cy + 6);
    ctx.stroke();
  }
  ctx.restore();
}

function drawExamCard(ctx: CanvasRenderingContext2D, card: PosterCardNode) {
  const { x, y, w, h, tiltRad, tint, item, globalIndex, meta } = card;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const padX = 28;
  const innerW = w - padX * 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);
  ctx.translate(-w / 2, -h / 2);

  // Soft pastel paper-lift drop shadow
  ctx.save();
  ctx.shadowColor = tint.shadow;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  traceRoundRect(ctx, 0, 0, w, h, 26);
  const grad = ctx.createLinearGradient(0, 0, w * 0.25, h);
  grad.addColorStop(0, tint.top);
  grad.addColorStop(1, tint.bottom);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // Subtle decorative tiny corner shine inside card
  ctx.save();
  traceRoundRect(ctx, 0, 0, w, h, 26);
  ctx.clip();
  const shine = ctx.createRadialGradient(w * 0.88, h * 0.12, 8, w * 0.88, h * 0.12, 130);
  shine.addColorStop(0, 'rgba(255,255,255,0.68)');
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  // Crisp handmade dotted rounded border
  ctx.save();
  traceRoundRect(ctx, 0, 0, w, h, 26);
  ctx.strokeStyle = tint.border;
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 6]);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // Inner delicate hairline accent frame
  ctx.save();
  traceRoundRect(ctx, 7, 7, w - 14, h - 14, 20);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // Cute translucent washi tape strip holding the card to the poster!
  const tapeAngle = globalIndex % 2 === 0 ? -0.06 : 0.05;
  drawWashiTape(ctx, w / 2, -2, 86, 22, tapeAngle, tint.tape);

  // Numbered roadmap badge pill in top-left corner
  const numStr = String(globalIndex + 1).padStart(2, '0');
  ctx.save();
  ctx.beginPath();
  ctx.arc(32, 34, 19, 0, Math.PI * 2);
  ctx.fillStyle = tint.accent;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  drawPopText(ctx, numStr, 32, 35, 17.5, '#FFFFFF', 'center', 0.25);
  ctx.restore();

  // Date & Day label next to badge
  ctx.textBaseline = 'middle';
  const shortDate = item.dateLabel.replace(/,\s*2027$/, '');
  const dateText = `${item.dayLabel.slice(0, 3)}, ${shortDate}`;
  drawPopText(ctx, dateText, 60, 35, 21.5, tint.accent, 'left', 0.4);

  // Optional exam start time & duration pill on top right
  if (meta?.startTime) {
    const timeLabel = meta.duration ? `${meta.startTime} · ${meta.duration}` : meta.startTime;
    const tw = measureHandText(ctx, timeLabel, 15.5);
    const pillW = tw + 22;
    const pillH = 26;
    const px = w - padX - pillW + 8;
    const py = 21;
    traceRoundRect(ctx, px, py, pillW, pillH, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
    ctx.fill();
    ctx.strokeStyle = tint.border;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    drawPopText(ctx, timeLabel, px + pillW / 2, py + pillH / 2 + 0.5, 15.5, tint.accent, 'center', 0.2);
  }

  // Soft dotted divider below date header
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(padX, 62);
  ctx.lineTo(w - padX, 62);
  ctx.strokeStyle = tint.border;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([4, 5]);
  ctx.stroke();
  ctx.restore();

  // HERO subject name in Monday Feelings — wraps cleanly inside card margins and adjusts font size proportionally!
  const subjectText = formatCommaSubjects(item.subjectLabel);
  const bodyTop = 70;
  const bodyBottom = h - 38;
  const bodyAvailH = bodyBottom - bodyTop;
  const maxTextW = innerW - 14;

  const { fontSize: chosenSize, lineHeight: lineH, lines: wrapped } = fitCardSubjectText({
    text: subjectText,
    maxWidth: maxTextW,
    maxHeight: bodyAvailH,
    measureWidth: (segment, fs) => measureHandText(ctx, segment, fs),
  });

  const textBlockH = wrapped.length * lineH;
  const textStartY = bodyTop + Math.max(0, (bodyAvailH - textBlockH) / 2) + lineH * 0.5;
  const textStrokeW = chosenSize >= 28 ? 0.7 : chosenSize >= 20 ? 0.35 : 0.18;
  const highlightH = chosenSize >= 20 ? Math.max(9, chosenSize * 0.4) : Math.max(6, chosenSize * 0.32);

  ctx.save();
  traceRoundRect(ctx, padX - 4, bodyTop - 4, innerW + 8, bodyAvailH + 8, 8);
  ctx.clip();
  ctx.textBaseline = 'middle';

  wrapped.forEach((line, idx) => {
    const ly = textStartY + idx * lineH;
    const lw = Math.min(maxTextW, measureHandText(ctx, line, chosenSize));
    const barW = Math.min(innerW - 4, lw + 12);
    // Soft highlighter marker swipe behind the text for true handmade stationery feel
    ctx.save();
    traceRoundRect(ctx, w / 2 - barW / 2, ly + chosenSize * 0.08, barW, highlightH, 6);
    ctx.fillStyle = tint.highlight;
    ctx.fill();
    ctx.restore();

    drawPopText(ctx, line, w / 2, ly, chosenSize, '#25324D', 'center', textStrokeW);
  });

  ctx.restore();

  // Bottom row: cute hand-drawn wall-poster check-off box + tiny encouraging note
  const footY = h - 22;
  ctx.textBaseline = 'middle';

  traceRoundRect(ctx, padX, footY - 9, 18, 18, 5);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fill();
  ctx.strokeStyle = tint.accent;
  ctx.lineWidth = 2;
  ctx.stroke();

  drawPopText(ctx, 'done!', padX + 26, footY + 0.5, 16, tint.accent, 'left', 0.2);

  // Little right-aligned gap hint with crisp singular/plural grammar
  const days = item.gapDaysFromPrev;
  const vibeText =
    days === null
      ? 'First paper!'
      : item.isTight
        ? days <= 0
          ? 'Same day!'
          : days === 1
            ? '1 day · prep early!'
            : '2 days to revise'
        : `${days} days to prep`;
  drawPopText(ctx, vibeText, w - padX - 18, footY + 0.5, 16, tint.accent, 'right', 0.2);

  // Tiny rotating corner doodle sticker inside bottom-right
  const doodleType = globalIndex % 4;
  if (doodleType === 0) drawSparkle(ctx, w - padX + 2, footY, 7.5, tint.border);
  else if (doodleType === 1) drawHeart(ctx, w - padX + 2, footY + 1, 6.5, tint.border);
  else if (doodleType === 2) drawTinyStar(ctx, w - padX + 2, footY, 7, tint.border, undefined, 0.2);
  else drawSparkle(ctx, w - padX + 2, footY, 7, tint.accent);

  ctx.restore();
}

/** Cute celebratory doodle card placed in the open companion slot when the exam count is odd. */
function drawAllDoneCompanionSlot(ctx: CanvasRenderingContext2D, slot: { x: number; y: number; w: number; h: number }) {
  const { x, y, w, h } = slot;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(0.015);
  ctx.translate(-w / 2, -h / 2);

  traceRoundRect(ctx, 14, 14, w - 28, h - 28, 28);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(196, 174, 232, 0.72)';
  ctx.lineWidth = 2.6;
  ctx.setLineDash([7, 7]);
  ctx.stroke();
  ctx.setLineDash([]);

  drawCloudDoodle(ctx, w * 0.28, h * 0.34, 0.78, '#FFFDF9', '#E6B8CE');
  drawSparkle(ctx, w * 0.72, h * 0.30, 12, '#FFE08A', '#D9A734');
  drawHeart(ctx, w * 0.80, h * 0.64, 10, '#FF9FC0');
  drawTinyStar(ctx, w * 0.20, h * 0.68, 9, '#B6EBD4', '#5CA885', 0.2);
  drawLeafSprig(ctx, w * 0.5, h * 0.78, 0.9, 0);

  ctx.textBaseline = 'middle';
  drawPopText(ctx, 'Exams Complete!', w / 2, h * 0.46, 30, '#6B52A8', 'center', 0.5);
  drawPopText(ctx, 'Time to celebrate & rest', w / 2, h * 0.62, 19, '#8474B0', 'center', 0.25);

  ctx.restore();
}

function drawPosterFooter(
  ctx: CanvasRenderingContext2D,
  layout: PosterPageLayout,
  quote: string,
) {
  if (layout.isLastPage) {
    const areaTop = layout.footerTopY + 10;
    const areaH = POSTER_H - POSTER_FRAME_INSET - 24 - areaTop;
    const centerY = areaTop + areaH * 0.45;

    // Gentle dotted top separator line above the Fliky wall-note
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(100, areaTop);
    ctx.lineTo(POSTER_W - 100, areaTop);
    ctx.strokeStyle = 'rgba(182, 198, 232, 0.65)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 8]);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // Official Fliky mascot sticker on the left!
    const flikyX = 192;
    const flikyY = centerY;
    drawFlikyMascot(ctx, flikyX, flikyY, 152);

    // Fliky tiny nametag ribbon underneath
    const nameW = 78;
    traceRoundRect(ctx, flikyX - nameW / 2, flikyY + 72, nameW, 24, 12);
    ctx.fillStyle = '#EBF5FF';
    ctx.fill();
    ctx.strokeStyle = '#8BC0F7';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textBaseline = 'middle';
    drawPopText(ctx, 'Fliky', flikyX, flikyY + 84.5, 18, '#1D56B0', 'center', 0.3);

    // Speech cloud holding the motivational quote!
    const bx = 296;
    const bw = POSTER_W - bx - 178;
    const bh = 136;
    const by = centerY - bh / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(140, 156, 204, 0.14)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    traceRoundRect(ctx, bx, by, bw, bh, 32);
    const sg = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    sg.addColorStop(0, '#FFFFFF');
    sg.addColorStop(1, '#FFF8FD');
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.restore();

    // Dotted cloud border + little speech tail pointing to Fliky
    ctx.save();
    traceRoundRect(ctx, bx, by, bw, bh, 32);
    ctx.strokeStyle = '#EDA5C4';
    ctx.lineWidth = 2.8;
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Little speech tail bubble dots linking speech cloud to Fliky
    ctx.beginPath();
    ctx.arc(bx - 16, centerY + 6, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#EDA5C4';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(bx - 31, centerY + 14, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#EDA5C4';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Tiny decorative label pill at top-left of quote cloud
    const noteLabel = 'a note for your wall';
    const nlw = measureHandText(ctx, noteLabel, 16) + 26;
    traceRoundRect(ctx, bx + 28, by - 13, nlw, 26, 13);
    ctx.fillStyle = '#FFF0F6';
    ctx.fill();
    ctx.strokeStyle = '#EDA5C4';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    drawPopText(ctx, noteLabel, bx + 28 + nlw / 2, by + 0.5, 16, '#A9416B', 'center', 0.25);

    // Warm motivational quote inside the speech cloud
    const qLines = wrapTextLines(ctx, `"${quote}"`, bw - 68, 24);
    const qLineH = 34;
    const qTotalH = qLines.length * qLineH;
    const qStartY = by + (bh - qTotalH) / 2 + qLineH * 0.5 + 4;
    ctx.textBaseline = 'middle';
    qLines.forEach((line, idx) => {
      drawPopText(ctx, line, bx + bw / 2, qStartY + idx * qLineH, 24, '#36415C', 'center', 0.35);
    });

    // Cozy coffee mug doodle + tiny hearts on right side of footer
    drawCoffeeMugDoodle(ctx, POSTER_W - 118, centerY + 6, 1.05);
    drawHeart(ctx, POSTER_W - 86, centerY - 40, 8, '#FFA3C2');
    drawSparkle(ctx, POSTER_W - 146, centerY - 38, 8, '#FFD479');

    // Bottom tiny sign-off line
    const signOff =
      layout.totalPages > 1
        ? `Lambda Prep  ·  You've got this!  ·  Page ${layout.pageIndex + 1} of ${layout.totalPages}`
        : `Lambda Prep  ·  Tape me above your desk & tick off every exam as you go!`;
    drawPopText(ctx, signOff, POSTER_W / 2, POSTER_H - POSTER_FRAME_INSET - 30, 18, '#818DAD', 'center', 0.22);
  } else {
    // Slim cozy footer on intermediate pages
    const fy = POSTER_H - POSTER_FRAME_INSET - 36;
    ctx.textBaseline = 'middle';
    drawPopText(
      ctx,
      `Lambda Prep  ·  Keep going  ·  Page ${layout.pageIndex + 1} of ${layout.totalPages}`,
      POSTER_W / 2,
      fy,
      19.5,
      '#7B87AB',
      'center',
      0.28,
    );
  }

  ctx.textBaseline = 'alphabetic';
}

/**
 * Renders every page of the handmade pastel timetable wall poster onto high-DPI canvases.
 * Useful both for PDF generation and visual inspection previews.
 */
export async function renderTimetablePosterPages({
  timetable,
  gapPlan,
  quote,
  scale = 2,
}: {
  timetable: ExamTimetable;
  gapPlan: readonly GapPlanItem[];
  quote?: string;
  scale?: number;
}): Promise<HTMLCanvasElement[]> {
  await ensureMondayFeelingsLoaded();

  const chosenQuote =
    quote ?? MOTIVATIONAL_QUOTES[Math.floor(Math.random() * MOTIVATIONAL_QUOTES.length)]!;
  const timeLookup = buildTimetableTimeLookup(timetable);
  const pages = buildTimetablePosterLayout({ gapPlan, timeLookup });

  return pages.map((layout) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(POSTER_W * scale);
    canvas.height = Math.round(POSTER_H * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    ctx.scale(scale, scale);

    // 1. Pastel art paper background, watercolor blooms, dot grid, double dotted frame
    drawPosterBackground(ctx, layout.pageIndex);

    // 2. Scrapbook header banner with washi tape & doodles
    drawPosterHeader(ctx, timetable, gapPlan.length, layout);

    // 3. Optional continuation pill from previous page
    if (layout.hasPrevPageConnector && layout.cards[0]) {
      const first = layout.cards[0];
      drawContinuationTag(ctx, first.x + first.w / 2, layout.headerBottomY + 12, 'continued from previous page');
    }

    // 4. Graceful serpentine dotted connecting curves (drawn beneath card shadows/edges cleanly)
    for (const conn of layout.connectors) {
      drawConnectorPath(ctx, conn);
    }

    // 5. Big plush pastel exam cards with slight gradients, dotted borders & highlighter swipes
    for (const card of layout.cards) {
      drawExamCard(ctx, card);
    }

    // 6. Cute celebratory doodle slot when last row has an odd number of exams
    if (layout.emptySlot && layout.isLastPage) {
      drawAllDoneCompanionSlot(ctx, layout.emptySlot);
    }

    // 7. Optional continuation cue to next page
    if (layout.hasNextPageConnector && layout.cards.length > 0) {
      const last = layout.cards[layout.cards.length - 1]!;
      drawContinuationTag(ctx, last.x + last.w / 2, layout.footerTopY - 6, 'continues on next page', 'right');
    }

    // 8. Adorable Fliky mascot + speech cloud motivational quote footer!
    drawPosterFooter(ctx, layout, chosenQuote);

    return canvas;
  });
}

/**
 * Generates and downloads a handmade pastel art A4 wall-poster timetable PDF
 * named `Timetable 2027 ICSE.pdf` or `Timetable 2027 ISC.pdf`, rendered in
 * Monday Feelings with dotted borders, slight pastel gradients, connecting curves,
 * doodles, and Fliky sharing a motivational quote at the bottom.
 */
export async function downloadTimetablePdf({
  timetable,
  gapPlan,
}: {
  timetable: ExamTimetable;
  gapPlan: readonly GapPlanItem[];
}): Promise<void> {
  const canvases = await renderTimetablePosterPages({ timetable, gapPlan, scale: 2 });
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = doc.internal.pageSize.getWidth(); // 210
  const pageH = doc.internal.pageSize.getHeight(); // 297

  canvases.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    // High quality JPEG keeps 300 DPI handmade artwork razor-sharp & fast to download
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    doc.addImage(dataUrl, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
  });

  doc.save(`${timetable.board} Boards 2027 - Personalized Timetable.pdf`);
}
