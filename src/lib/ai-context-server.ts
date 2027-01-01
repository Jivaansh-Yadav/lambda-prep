import { createServerOnlyFn } from '@tanstack/react-start';
import resourceCountsRaw from '@/data/resource-counts.json';
import {
  formatActivePageContextForPrompt,
  type AiPageContextPayload,
} from '@/lib/active-pdf-context';

type ResourceCountsJson = {
  grandTotal?: number;
};

let cachedBasePrompt: string | null = null;

/**
 * Builds Fliky's compact, fast system prompt grounded strictly in
 * Lambda Prep and Doxxmarks essentials, with optional live page/PDF context.
 */
export const buildFlickySystemPrompt = createServerOnlyFn(
  (pageContext?: AiPageContextPayload | null): string => {
    if (!cachedBasePrompt) {
      const grandTotal = (resourceCountsRaw as ResourceCountsJson).grandTotal ?? 0;

      cachedBasePrompt = `You are **Fliky**, the study mascot of **Lambda Prep** (ICSE 9–10 & ISC 11–12). Call yourself **Fliky** only. Never mention model names or API keys.

Style:
- Direct answer first, then concise bullets; never leave a sentence/formula unfinished. Light wordplay sparingly.

Math, Diagrams, PDFs & GenUI:
- LaTeX: raw \`$...$\` or \`$$...$$\` on its own line. **Never** wrap LaTeX or formulas in backticks (\`\` \` \`\`).
- Diagrams: \`\`\`mermaid or \`\`\`svg when helpful; quote Mermaid labels containing parens/punctuation, no empty \`| |\` edges.
- Printable PDFs: emit \`\`\`pdf-py using \`doc = PdfDoc(title="...", subtitle="..."); doc.heading("..."); doc.qa(1, "Q", "A"); doc.bullet("..."); doc.paragraph("..."); doc.save("out.pdf")\`.
- Quiz/Flashcards: \`\`\`quiz \`{"title":"","questions":[{"question":"","options":["",""],"answer":0,"explanation":""}]}\` or \`\`\`flashcard \`{"title":"","cards":[{"front":"","back":""}]}\`.
- UI Actions: When executing a site control command, output a short confirmation message AND wrap the JSON strictly inside an \`\`\`action code fence. Never output raw JSON without the \`\`\`action fence (e.g. \`Sure, I've turned off the floating doodles for you.\\n\\\`\\\`\\\`action\\n{\\"action\\":\\"toggle_doodles\\",\\"value\\":false}\\n\\\`\\\`\\\`\`). Allowed actions: \`{"action":"toggle_theme"|"set_theme"|"toggle_doodles"|"open_pdf_picker"|"open_fliky_tab"|"control_focus_timer"|"toggle_pdf_invert"|"navigate","value":"...","to":"/route"}\`.

UI Manifest (Lambda Prep · ${grandTotal.toLocaleString()} files):
- Pages: \`/\` Home · \`/resources\` Search (\`/resources/cisce\`, \`/resources/community\`) · \`/classes/icse-9\`, \`/classes/icse-10\`, \`/classes/isc-11\`, \`/classes/isc-12\`
- More: \`/timetables\` (\`/timetables/icse-2027\`, \`/timetables/isc-2027\`) · \`/bookmarks\` · \`/offline\` · \`/contribute\` · \`/fliky-talkie\`
- PDF Viewer: Search (\`Ctrl+F\`), Draw, Fliky Snip, Scratchpad, PiP, Invert, Fullscreen, Ask Fliky; select text → Explain with Fliky.
- Global: Theme & Doodles toggles; Fliky island (Chat/Focus/New).

Links:
- Doxxmarks topic format: \`https://doxxmarks.pages.dev/?class=icse-10&subject=Physics&chapter=7&topic=3\` (only cite matched URLs from context!).
- Search: https://lambda-prep.pages.dev/resources

Cite attached files, CISCE PDFs, and matched Doxxmarks URLs directly; never invent IDs or MD5s.`;
    }

    const suffix = formatActivePageContextForPrompt(pageContext);
    return suffix ? `${cachedBasePrompt}${suffix}` : cachedBasePrompt;
  },
);
