export type RouteMode = 'text-only' | 'pdf-text' | 'vision' | 'admin';

export interface ClientRouteInput {
  prompt: string;
  hasImageFile: boolean;
  pdfExtractedText?: string;
  pdfRenderedImages?: string[]; // Base64 JPEG data URLs for scanned/diagram PDFs
  escalate?: boolean; // True when user clicks compact "Think harder" button
}

export interface ClientRouteOutput {
  routeMode: RouteMode;
  extractedText?: string;
  imageDataUrls?: string[];
}

const SMART_TASK_REGEX =
  /\b(pdf|study\s*sheet|notes\s*pdf|worksheet|quiz|mcq|flashcard|flowchart|diagram|mermaid|derive|prove|solve|numericals?|code|program|compare|difference\s+between|step\s*by\s*step)\b/i;

export function classifyPromptClientSide(
  input: ClientRouteInput,
): ClientRouteOutput {
  const {
    prompt,
    hasImageFile,
    pdfExtractedText,
    pdfRenderedImages,
    escalate,
  } = input;

  // 1. Images or PDFs with visual/scanned pages -> Nemotron 3.5 Super VL
  if (hasImageFile || (pdfRenderedImages && pdfRenderedImages.length > 0)) {
    return {
      routeMode: 'vision',
      extractedText: pdfExtractedText,
      imageDataUrls: pdfRenderedImages,
    };
  }

  // 2. Client-rendered text PDF, GenUI blocks, complex reasoning, or manual escalation -> Groq 70B
  const hasPdfText = Boolean(pdfExtractedText && pdfExtractedText.trim().length > 0);
  if (hasPdfText || escalate || SMART_TASK_REGEX.test(prompt)) {
    return {
      routeMode: 'pdf-text',
      extractedText: pdfExtractedText,
    };
  }

  // 3. Default lightweight text chat -> Groq 8B (with Nemotron Lightning fallback)
  return {
    routeMode: 'text-only',
  };
}
