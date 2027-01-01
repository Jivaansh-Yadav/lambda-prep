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
  | 'navigate';

export interface AiFrontendActionData {
  action: AiFrontendActionKind;
  value?: string | boolean | undefined;
  label?: string | undefined;
  to?: string | undefined;
}

const ALLOWED_ACTION_KINDS = new Set<AiFrontendActionKind>([
  'toggle_theme',
  'set_theme',
  'toggle_doodles',
  'open_pdf_picker',
  'navigate',
]);

const ALLOWED_NAV_PREFIXES = [
  '/',
  '/resources',
  '/classes',
  '/timetables',
  '/bookmarks',
  '/offline',
  '/contribute',
  '/fliky-talkie',
] as const;

function safeJsonParse(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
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

  // Single-question shorthand: { question, options, answer, explanation? }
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

  // Single-card shorthand: { front, back }
  const single = normalizeFlashcard(rec);
  return single ? { title, cards: [single] } : null;
}

function isAllowedInternalRoute(to: string): boolean {
  if (!to.startsWith('/') || to.startsWith('//')) return false;
  const path = to.split(/[?#]/, 1)[0] ?? '';
  return ALLOWED_NAV_PREFIXES.some((prefix) =>
    prefix === '/' ? path === '/' : path === prefix || path.startsWith(`${prefix}/`),
  );
}

/** Parses a fenced ```action JSON block strictly against the allowlisted frontend toolset. */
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

  if (action === 'toggle_doodles') {
    const val = typeof rec.value === 'boolean' ? rec.value : undefined;
    return { action, value: val, label };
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
