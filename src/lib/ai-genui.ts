export interface AiQuizQuestion {
  question: string;
  options: string[];
  /** Zero-based index of the correct option. */
  answer: number;
  explanation?: string | undefined;
}

export interface AiQuizData {
  title?: string | undefined;
  questions: AiQuizQuestion[];
}

export interface AiFlashcard {
  front: string;
  back: string;
}

export interface AiFlashcardDeckData {
  title?: string | undefined;
  cards: AiFlashcard[];
}

export type AiFrontendActionKind =
  | 'toggle_theme'
  | 'set_theme'
  | 'toggle_doodles'
  | 'open_pdf_picker'
  | 'open_fliky_tab'
  | 'control_focus_timer'
  | 'toggle_pdf_invert'
  | 'navigate';

export interface AiFrontendActionData {
  action: AiFrontendActionKind;
  value?: string | boolean | undefined;
  presetId?: '25-5' | '50-10' | '15-3' | undefined;
  label?: string | undefined;
  to?: string | undefined;
}

const ALLOWED_ACTION_KINDS = new Set<AiFrontendActionKind>([
  'toggle_theme',
  'set_theme',
  'toggle_doodles',
  'open_pdf_picker',
  'open_fliky_tab',
  'control_focus_timer',
  'toggle_pdf_invert',
  'navigate',
]);

const ALLOWED_FLIKY_TABS = new Set(['chat', 'countdown', 'pomodoro', 'updates']);
const ALLOWED_TIMER_COMMANDS = new Set(['start', 'pause', 'reset', 'toggle']);
const ALLOWED_TIMER_PRESETS = new Set(['25-5', '50-10', '15-3']);

const EXACT_ALLOWED_ROUTES = new Set([
  '/',
  '/resources',
  '/resources/cisce',
  '/resources/community',
  '/bookmarks',
  '/offline',
  '/timetables',
  '/timetables/icse-2027',
  '/timetables/isc-2027',
  '/contribute',
  '/fliky-talkie',
]);

const ALLOWED_CLASS_SLUGS = new Set(['icse-9', 'icse-10', 'isc-11', 'isc-12']);

function safeJsonParse(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function coerceOptionalBoolean(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
  }
  if (typeof raw === 'string') {
    const norm = raw.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'on' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'off' || norm === 'no') return false;
  }
  return undefined;
}

function normalizeQuizQuestion(item: unknown): AiQuizQuestion | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as Record<string, unknown>;
  const question = typeof rec.question === 'string' ? rec.question.trim() : '';
  if (!question) return null;
  if (!Array.isArray(rec.options)) return null;
  const options = rec.options
    .map((o) => (typeof o === 'string' ? o.trim() : String(o ?? '').trim()))
    .filter((o) => o.length > 0);
  if (options.length < 2 || options.length > 6) return null;

  let answer = -1;
  if (typeof rec.answer === 'number' && Number.isInteger(rec.answer)) {
    answer = rec.answer;
  } else if (typeof rec.answer === 'string') {
    const asNum = Number(rec.answer);
    if (Number.isInteger(asNum) && rec.answer.trim() !== '') {
      answer = asNum;
    } else {
      const idx = options.findIndex(
        (opt) => opt.toLowerCase() === rec.answer!.toString().trim().toLowerCase(),
      );
      if (idx >= 0) answer = idx;
    }
  }
  if (answer < 0 || answer >= options.length) return null;

  const explanation =
    typeof rec.explanation === 'string' && rec.explanation.trim()
      ? rec.explanation.trim()
      : undefined;

  return { question, options, answer, explanation };
}

/** Parses a fenced ```quiz JSON block safely. Returns null on malformed/incomplete JSON. */
export function parseAiQuizBlock(raw: string): AiQuizData | null {
  const parsed = safeJsonParse(raw);
  if (!parsed) return null;

  if (Array.isArray(parsed)) {
    const questions = parsed
      .map(normalizeQuizQuestion)
      .filter((q): q is AiQuizQuestion => q !== null)
      .slice(0, 12);
    return questions.length > 0 ? { questions } : null;
  }

  if (typeof parsed !== 'object') return null;
  const rec = parsed as Record<string, unknown>;
  const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : undefined;

  if (Array.isArray(rec.questions)) {
    const questions = rec.questions
      .map(normalizeQuizQuestion)
      .filter((q): q is AiQuizQuestion => q !== null)
      .slice(0, 12);
    return questions.length > 0 ? { title, questions } : null;
  }

  const single = normalizeQuizQuestion(rec);
  return single ? { title, questions: [single] } : null;
}

function normalizeFlashcard(item: unknown): AiFlashcard | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as Record<string, unknown>;
  const front = typeof rec.front === 'string' ? rec.front.trim() : '';
  const back = typeof rec.back === 'string' ? rec.back.trim() : '';
  if (!front || !back) return null;
  return { front, back };
}

/** Parses a fenced ```flashcard or ```flashcards JSON block safely. */
export function parseAiFlashcardBlock(raw: string): AiFlashcardDeckData | null {
  const parsed = safeJsonParse(raw);
  if (!parsed) return null;

  if (Array.isArray(parsed)) {
    const cards = parsed
      .map(normalizeFlashcard)
      .filter((c): c is AiFlashcard => c !== null)
      .slice(0, 20);
    return cards.length > 0 ? { cards } : null;
  }

  if (typeof parsed !== 'object') return null;
  const rec = parsed as Record<string, unknown>;
  const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : undefined;

  if (Array.isArray(rec.cards)) {
    const cards = rec.cards
      .map(normalizeFlashcard)
      .filter((c): c is AiFlashcard => c !== null)
      .slice(0, 20);
    return cards.length > 0 ? { title, cards } : null;
  }

  const single = normalizeFlashcard(rec);
  return single ? { title, cards: [single] } : null;
}

function isAllowedInternalRoute(to: string): boolean {
  if (!to.startsWith('/') || to.startsWith('//')) return false;
  const rawPath = (to.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '') || '/';
  if (EXACT_ALLOWED_ROUTES.has(rawPath)) return true;
  const parts = rawPath.split('/').filter(Boolean);
  if (parts[0] === 'classes' && parts[1] && ALLOWED_CLASS_SLUGS.has(parts[1])) {
    if (parts.length === 2) return true;
    if (parts.length === 3 && /^[a-z0-9-]+$/.test(parts[2] ?? '')) return true;
  }
  return false;
}

/** Parses a fenced or bare action JSON block strictly against the allowlisted frontend toolset. */
export function parseAiActionBlock(raw: string): AiFrontendActionData | null {
  const parsed = safeJsonParse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  const actionRaw = typeof rec.action === 'string' ? rec.action.trim().toLowerCase() : '';
  if (!ALLOWED_ACTION_KINDS.has(actionRaw as AiFrontendActionKind)) return null;
  const action = actionRaw as AiFrontendActionKind;

  const label =
    typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 48) : undefined;

  if (action === 'set_theme') {
    const val = typeof rec.value === 'string' ? rec.value.trim().toLowerCase() : '';
    if (val !== 'light' && val !== 'dark' && val !== 'system') return null;
    return { action, value: val, label };
  }

  if (action === 'toggle_doodles' || action === 'toggle_pdf_invert') {
    const val = coerceOptionalBoolean(rec.value);
    return { action, value: val, label };
  }

  if (action === 'open_fliky_tab') {
    const val = typeof rec.value === 'string' ? rec.value.trim().toLowerCase() : 'chat';
    if (!ALLOWED_FLIKY_TABS.has(val)) return null;
    return { action, value: val, label };
  }

  if (action === 'control_focus_timer') {
    const valRaw = typeof rec.value === 'string' ? rec.value.trim().toLowerCase() : 'toggle';
    const cmd = valRaw === 'resume' ? 'start' : valRaw === 'stop' ? 'pause' : valRaw;
    if (!ALLOWED_TIMER_COMMANDS.has(cmd)) return null;
    const presetRaw =
      typeof rec.presetId === 'string' && ALLOWED_TIMER_PRESETS.has(rec.presetId.trim())
        ? (rec.presetId.trim() as '25-5' | '50-10' | '15-3')
        : undefined;
    return { action, value: cmd, presetId: presetRaw, label };
  }

  if (action === 'navigate') {
    const toRaw =
      typeof rec.to === 'string'
        ? rec.to.trim()
        : typeof rec.value === 'string'
          ? rec.value.trim()
          : '';
    if (!toRaw || !isAllowedInternalRoute(toRaw)) return null;
    return { action, to: toRaw, label };
  }

  return { action, label };
}

/**
 * Wraps bare standalone `{"action":...}` JSON lines into ```action code blocks
 * so AiMarkdown renders an interactive control chip instead of raw JSON.
 */
export function wrapBareActionJsonBlocks(markdown: string): string {
  if (!markdown || !markdown.includes('"action"')) return markdown;
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment.replace(/^[ \t]*(\{[^\n]*?"action"[^\n]*\})[ \t]*$/gm, (full, jsonCandidate: string) => {
        const parsed = parseAiActionBlock(jsonCandidate);
        return parsed ? `\n\`\`\`action\n${jsonCandidate.trim()}\n\`\`\`\n` : full;
      });
    })
    .join('');
}

/**
 * Extracts all valid frontend actions from an assistant reply (both fenced ```action blocks
 * and bare single-line `{"action":...}` JSON objects).
 */
export function extractAiActionsFromContent(content: string): AiFrontendActionData[] {
  if (!content) return [];
  const actions: AiFrontendActionData[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: AiFrontendActionData | null) => {
    if (!item) return;
    const key = JSON.stringify([item.action, item.value ?? null, item.presetId ?? null, item.to ?? null]);
    if (seen.has(key)) return;
    seen.add(key);
    actions.push(item);
  };

  const fencedRegex = /```action\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(content)) !== null) {
    pushUnique(parseAiActionBlock(match[1] ?? ''));
  }

  const outsideFences = content.split(/```[\s\S]*?```/g);
  const bareLineRegex = /^[ \t]*(\{[^\n]*?"action"[^\n]*\})[ \t]*$/gm;
  for (const part of outsideFences) {
    let lineMatch: RegExpExecArray | null;
    while ((lineMatch = bareLineRegex.exec(part)) !== null) {
      pushUnique(parseAiActionBlock(lineMatch[1] ?? ''));
    }
  }

  return actions;
}

/**
 * Deterministic fallback intent resolver for clear student site-control requests when
 * an LLM reply acknowledges a command in prose without emitting a structured action block.
 */
export function resolveDirectSiteControlIntent(userPrompt: string): AiFrontendActionData[] {
  const q = userPrompt.trim().toLowerCase();
  if (!q || q.length > 220) return [];

  const actions: AiFrontendActionData[] = [];

  // Doodles / Fliky GRR / Lone Wanderer / Family Man
  if (
    /\b(shut up|be quiet|keep quiet|go quiet|mute doodles?|turn doodles? off|disable doodles?|hide doodles?|stop doodles?|no doodles?|lone wanderer|turn yourself off|turn fliky off|turn off yourself)\b/.test(
      q,
    ) ||
    /\b(?:don'?t|do not|stop|no more|quit)\s+(?:grr|grring|scold|scolding|bark|laser)\b/.test(q) ||
    (/\b(?:grr|grring|scold|scolding)\b/.test(q) && /\b(?:off|stop|no more|never|quit|quiet)\b/.test(q))
  ) {
    actions.push({ action: 'toggle_doodles', value: false });
  } else if (
    /\b(turn doodles? on|enable doodles?|show doodles?|bring doodles? back|family man|unmute doodles?|wake doodles? up)\b/.test(
      q,
    )
  ) {
    actions.push({ action: 'toggle_doodles', value: true });
  }

  // Theme controls
  if (/\b(dark mode|dark theme|night mode|switch to dark|set theme to dark|turn on dark)\b/.test(q)) {
    actions.push({ action: 'set_theme', value: 'dark' });
  } else if (
    /\b(light mode|light theme|day mode|switch to light|set theme to light|turn on light)\b/.test(q)
  ) {
    actions.push({ action: 'set_theme', value: 'light' });
  } else if (/\b(system theme|auto theme|default theme)\b/.test(q)) {
    actions.push({ action: 'set_theme', value: 'system' });
  } else if (/\b(toggle theme|switch theme|flip theme)\b/.test(q)) {
    actions.push({ action: 'toggle_theme' });
  }

  // PDF dark reading / invert mode
  if (
    /\b(invert(?:ed)? pdf|pdf dark(?: reading)? mode|dark pdf|toggle pdf invert)\b/.test(q)
  ) {
    const val = /\b(off|disable|normal)\b/.test(q)
      ? false
      : /\b(on|enable)\b/.test(q)
        ? true
        : undefined;
    actions.push({ action: 'toggle_pdf_invert', value: val });
  }

  // Focus / Pomodoro timer
  if (/\b(start|begin|resume)\b.*\b(timer|pomodoro|focus)\b/.test(q)) {
    actions.push({ action: 'control_focus_timer', value: 'start' });
  } else if (/\b(pause|stop)\b.*\b(timer|pomodoro|focus)\b/.test(q)) {
    actions.push({ action: 'control_focus_timer', value: 'pause' });
  } else if (/\b(reset)\b.*\b(timer|pomodoro|focus)\b/.test(q)) {
    actions.push({ action: 'control_focus_timer', value: 'reset' });
  } else if (/\b(open|show|switch to)\b.*\b(pomodoro|focus tab|focus timer)\b/.test(q)) {
    actions.push({ action: 'open_fliky_tab', value: 'pomodoro' });
  } else if (/\b(open|show|switch to)\b.*\b(exam countdown|countdown tab)\b/.test(q)) {
    actions.push({ action: 'open_fliky_tab', value: 'countdown' });
  } else if (/\b(open|show|switch to)\b.*\b(updates? tab|notifications? tab)\b/.test(q)) {
    actions.push({ action: 'open_fliky_tab', value: 'updates' });
  }

  // Explicit route navigation — skip when user is asking to generate/build a PDF sheet.
  const isPdfGenPrompt = /\b(generate|create|make|build|export|compile|write)\b.*\bpdf\b/i.test(q);
  if (!isPdfGenPrompt && /\b(open|go to|navigate to|take me to|show me)\b/.test(q)) {
    if (/\b(bookmarks?|saved)\b/.test(q)) actions.push({ action: 'navigate', to: '/bookmarks' });
    else if (/\b(timetables?|exam dates?|date sheet)\b/.test(q))
      actions.push({ action: 'navigate', to: '/timetables' });
    else if (/\b(offline)\b/.test(q)) actions.push({ action: 'navigate', to: '/offline' });
    else if (/\b(contribute|upload)\b/.test(q))
      actions.push({ action: 'navigate', to: '/contribute' });
    else if (/\b(resources?|library|search)\b/.test(q))
      actions.push({ action: 'navigate', to: '/resources' });
  }

  return actions;
}

/**
 * Extracts both fenced ```action blocks and bare {"action": ...} JSON objects,
 * stripping them from the visible chat bubble and returning clean text and action payloads.
 */
export function extractAndStripSiteActions(rawText: string): {
  cleanedText: string;
  actions: AiFrontendActionData[];
} {
  if (!rawText) return { cleanedText: '', actions: [] };
  const actions = extractAiActionsFromContent(rawText);

  const actionRegex = /```action\s*([\s\S]*?)\s*```|\{\s*"action"\s*:\s*"[^"]+"[\s\S]*?\}/g;

  const cleanedText = rawText
    .replace(actionRegex, (fullMatch, fencedJson) => {
      const candidate = (fencedJson ?? fullMatch).trim();
      const parsed = parseAiActionBlock(candidate);
      if (parsed) {
        return '';
      }
      return fullMatch;
    })
    .trim();

  return { cleanedText: cleanedText || rawText.replace(actionRegex, '').trim(), actions };
}

/** Detects replies containing a generated PDF builder block (Pyodide or script). */
export function isPdfGeneratorReplyContent(rawText: string): boolean {
  if (!rawText) return false;
  return (
    /```(?:pdf-py|python-pdf|pyodide-pdf)\b/i.test(rawText) ||
    /```(?:python|py|latex|tex|html)\b[\s\S]*(?:fpdf|reportlab|weasyprint|pypdf|document\.pdf|pdfkit|PdfDoc)/i.test(
      rawText,
    )
  );
}

/** Strips all fenced ```action blocks and bare {"action": ...} JSON objects from markdown. */
export function stripAiActionBlocks(rawText: string): string {
  if (!rawText || (!rawText.includes('```action') && !rawText.includes('"action"'))) {
    return rawText;
  }
  const fencedRegex = /```action\s*[\s\S]*?```/gi;
  const bareLineRegex = /^[ \t]*(\{[^\n]*?"action"[^\n]*\})[ \t]*$/gm;
  return rawText
    .replace(fencedRegex, '')
    .replace(bareLineRegex, (full, candidate: string) =>
      parseAiActionBlock(candidate) ? '' : full,
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Hides trailing unclosed ```action or bare {"action": ...} JSON during active streaming
 * so raw JSON brackets never flicker across the student's screen.
 */
export function sanitizeStreamingText(text: string): string {
  if (!text) return '';
  let clean = text;
  const openFence = clean.lastIndexOf('```action');
  const closeFence = clean.lastIndexOf('```');
  if (openFence !== -1 && closeFence <= openFence) {
    clean = clean.slice(0, openFence).trimEnd();
  }
  const bareJsonIdx = clean.lastIndexOf('{"action":');
  if (bareJsonIdx !== -1 && !clean.slice(bareJsonIdx).includes('}')) {
    clean = clean.slice(0, bareJsonIdx).trimEnd();
  }
  return clean;
}
