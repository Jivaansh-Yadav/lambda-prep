/**
 * Curated pool of 28 Fliky Talkie prompt suggestions spanning PDF generation,
 * flowcharts, definitions, site navigation/control (e.g. personalized timetable
 * PDF), resource search, Doxxmarks quizzes/notes, flashcards, and CISCE papers.
 *
 * The UI displays 4 random prompts at a time so students continuously discover
 * new capabilities.
 */

export interface FlikyPromptStarter {
  label: string;
  prompt: string;
  category:
    | 'pdf'
    | 'diagram'
    | 'definitions'
    | 'site'
    | 'resources'
    | 'doxxmarks'
    | 'practice'
    | 'concept';
}

export const FLIKY_PROMPT_STARTERS: readonly FlikyPromptStarter[] = [
  {
    category: 'pdf',
    label: 'Generate Top 25 Questions PDF',
    prompt: 'Create a downloadable pdf-py study sheet of the Top 25 ICSE Class 10 Physics board questions with concise step-by-step solutions and key formulas.',
  },
  {
    category: 'diagram',
    label: 'Draw Photosynthesis flowchart',
    prompt: 'Create a clean Mermaid flowchart for Photosynthesis (light & dark reactions) with the balanced chemical equation in LaTeX.',
  },
  {
    category: 'definitions',
    label: 'Key Physics definitions sheet',
    prompt: 'Give me crisp board-exam definitions with SI units for Ohm’s Law, EMF, internal resistance, specific heat capacity, and refractive index.',
  },
  {
    category: 'site',
    label: 'Get my personalized timetable PDF',
    prompt: 'Guide me to my personalized 2027 board exam timetable PDF poster on Lambda Prep and include a clickable site action link to open Timetables.',
  },
  {
    category: 'resources',
    label: 'Find Class 10 papers & PYQs',
    prompt: 'Search Lambda Prep for ICSE Class 10 specimen papers and official CISCE PYQ PDFs, and give me direct links to open them.',
  },
  {
    category: 'doxxmarks',
    label: 'Ohm’s Law notes & Doxxmarks quiz',
    prompt: 'Explain Ohm’s Law for ICSE Class 10 Physics with the LaTeX formula, a simple circuit diagram, a worked numerical, and the exact Doxxmarks topic link.',
  },
  {
    category: 'practice',
    label: 'Interactive Electricity flashcards',
    prompt: 'Make a 6-card interactive ```flashcard JSON deck covering ICSE Class 10 Current Electricity formulas, symbols, and SI units.',
  },
  {
    category: 'practice',
    label: '5-question MCQ quiz card',
    prompt: 'Create a 5-question interactive ```quiz JSON card on ICSE Class 10 Periodic Properties and Chemical Bonding with clear explanations.',
  },
  {
    category: 'resources',
    label: 'Questions from official CISCE PDF',
    prompt: 'Search official CISCE PDFs in the Lambda Prep library for ICSE Class 10 Chemistry competency questions and summarize 5 high-yield ones with answers.',
  },
  {
    category: 'pdf',
    label: 'Chemistry equations cheat-sheet PDF',
    prompt: 'Generate a downloadable pdf-py revision sheet of the most important balanced ICSE Class 10 Chemistry equations grouped by chapter.',
  },
  {
    category: 'diagram',
    label: 'History movement timeline flowchart',
    prompt: 'Draw a Mermaid flowchart showing the timeline of the Indian National Movement (1885–1947) with key dates and outcomes.',
  },
  {
    category: 'definitions',
    label: 'Biology terms & functions table',
    prompt: 'Create a crisp two-column table of important ICSE Biology definitions, exact locations, and functions for Genetics, Nervous System, and Excretion.',
  },
  {
    category: 'site',
    label: 'Switch dark mode & offline guide',
    prompt: 'Show me how to toggle dark mode using a quick action button and explain how 30-day offline PDFs and bookmarks work on Lambda Prep.',
  },
  {
    category: 'concept',
    label: 'Mole Concept solved numericals',
    prompt: 'Walk me through 3 board-style Mole Concept numericals step by step in LaTeX, highlighting where students lose units or rounding marks.',
  },
  {
    category: 'concept',
    label: 'Java dry-run output trace',
    prompt: 'Show me how to dry-run a tricky ICSE Class 10 Java loop/string output question in a neat step-by-step variable trace table.',
  },
  {
    category: 'doxxmarks',
    label: 'Open Doxxmarks revision topics',
    prompt: 'Recommend the highest-weightage ICSE Class 10 Physics and Chemistry chapters to revise next on Doxxmarks with direct topic links.',
  },
  {
    category: 'concept',
    label: 'English letter & email formats',
    prompt: 'Give me the exact CISCE-approved format templates for a Formal Letter, Informal Letter, Notice, and Email with marking-scheme tips.',
  },
  {
    category: 'diagram',
    label: 'Human heart circulation flowchart',
    prompt: 'Draw a clean Mermaid flowchart of double circulation in the human heart showing oxygenated and deoxygenated blood pathways.',
  },
  {
    category: 'resources',
    label: 'Find ISC Class 12 Maths PYQs',
    prompt: 'Help me find ISC Class 12 Mathematics past papers, sample papers, and revision notes in the Lambda Prep library.',
  },
  {
    category: 'pdf',
    label: 'Formula & checklist sprint PDF',
    prompt: 'Build a downloadable pdf-py last-week board exam sprint checklist covering Maths, Physics, and Chemistry high-yield revision tasks.',
  },
  {
    category: 'site',
    label: 'Open my personalized timetable',
    prompt: 'Open my personalized 2027 ICSE/ISC exam timetable.',
  },
  {
    category: 'site',
    label: 'Switch to dark mode',
    prompt: 'Switch to dark mode',
  },
  {
    category: 'site',
    label: 'Switch to light mode',
    prompt: 'Switch to light mode',
  },
  {
    category: 'site',
    label: 'Open my bookmarks',
    prompt: 'Open my saved bookmarks page.',
  },
  {
    category: 'site',
    label: 'Open offline library',
    prompt: 'Open my offline library of saved PDFs.',
  },
  {
    category: 'site',
    label: 'Start a 25-min focus timer',
    prompt: 'Start a 25-minute Pomodoro focus timer.',
  },
  {
    category: 'resources',
    label: 'Open a Class 10 Physics PDF',
    prompt: 'Find and give me a direct link to open an ICSE Class 10 Physics specimen paper PDF in Lambda Prep.',
  },
  {
    category: 'site',
    label: 'Turn off footer doodles',
    prompt: 'Turn doodles off',
  },
];

/**
 * Returns `count` unique random starter prompts from `pool` (Fisher-Yates).
 * Optionally skips labels from the previous visible batch so shuffling feels fresh.
 */
export function pickRandomStarters<T extends { label: string }>(
  pool: readonly T[],
  count = 4,
  excludeLabels?: ReadonlySet<string>,
  rng: () => number = Math.random,
): T[] {
  if (pool.length <= count) return [...pool];

  const preferred =
    excludeLabels && excludeLabels.size > 0
      ? pool.filter((item) => !excludeLabels.has(item.label))
      : pool;
  const source = preferred.length >= count ? [...preferred] : [...pool];

  for (let i = source.length - 1; i > 0; i -= 1) {
    const r = Math.max(0, Math.min(0.999999, rng()));
    const j = Math.floor(r * (i + 1));
    const tmp = source[i]!;
    source[i] = source[j]!;
    source[j] = tmp;
  }

  return source.slice(0, count);
}
