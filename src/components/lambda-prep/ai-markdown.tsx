import { useNavigate } from '@tanstack/react-router';
import DOMPurify from 'dompurify';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  FileDown,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { dispatchOpenFlikyChat, parseInternalResourceLink } from '@/lib/active-pdf-context';
import {
  layoutFlowchartGraph,
  parseFlowchartFallback,
  sanitizeMermaidCode,
} from '@/lib/ai-flowchart';
import {
  parseAiActionBlock,
  parseAiFlashcardBlock,
  parseAiQuizBlock,
  type AiFlashcardDeckData,
  type AiFrontendActionData,
  type AiQuizData,
} from '@/lib/ai-genui';
import { normalizeAssistantMarkdown, sanitizeMarkdownUrl } from '@/lib/ai-markdown';
import { loadDoodlesEnabled, saveDoodlesEnabled } from '@/lib/doodle-prefs';
import {
  generatePdfWithPyodide,
  inferPdfMetaFromScript,
  type PyodidePdfResult,
} from '@/lib/pyodide-pdf-runner';
import { useTheme } from '@/lib/theme';

let mermaidSeq = 0;

function ReactFlowchartFallback({
  code,
  markerId,
}: {
  code: string;
  markerId: string;
}) {
  const layout = useMemo(() => {
    const parsed = parseFlowchartFallback(code);
    return parsed ? layoutFlowchartGraph(parsed) : null;
  }, [code]);

  if (!layout) return null;

  return (
    <div className="lp-ai-diagram-canvas is-fallback" data-testid="ai-flowchart-fallback">
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        width="100%"
        className="max-h-[420px] w-full"
        role="img"
        aria-label="Flowchart diagram"
      >
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" className="fill-muted-foreground" />
          </marker>
        </defs>

        {layout.edges.map((edge, idx) => {
          const d = edge.isBackEdge
            ? layout.direction === 'TD'
              ? `M ${edge.x1} ${edge.y1} C ${edge.midX} ${edge.y1}, ${edge.midX} ${edge.y2}, ${edge.x2} ${edge.y2}`
              : `M ${edge.x1} ${edge.y1} C ${edge.x1} ${edge.midY}, ${edge.x2} ${edge.midY}, ${edge.x2} ${edge.y2}`
            : `M ${edge.x1} ${edge.y1} L ${edge.x2} ${edge.y2}`;
          return (
            <g key={idx}>
              <path
                d={d}
                fill="none"
                strokeWidth={1.6}
                strokeDasharray={edge.dashed ? '4 4' : undefined}
                markerEnd={`url(#${markerId})`}
                className="stroke-muted-foreground"
              />
              {edge.label && (
                <g>
                  <rect
                    x={edge.midX - Math.max(18, edge.label.length * 3.8 + 8)}
                    y={edge.midY - 9}
                    width={Math.max(36, edge.label.length * 7.6 + 16)}
                    height={18}
                    rx={6}
                    className="fill-background stroke-border"
                  />
                  <text
                    x={edge.midX}
                    y={edge.midY + 4}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    className="fill-foreground"
                  >
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {layout.nodes.map((node) => {
          const cx = node.x + node.width / 2;
          const cy = node.y + node.height / 2;
          const customFill = node.fill;
          const customStroke = node.stroke;
          return (
            <g key={node.id}>
              {node.shape === 'diamond' ? (
                <polygon
                  points={`${cx},${node.y - 4} ${node.x + node.width + 6},${cy} ${cx},${node.y + node.height + 4} ${node.x - 6},${cy}`}
                  fill={customFill || undefined}
                  stroke={customStroke || undefined}
                  strokeWidth={1.5}
                  className={`${customFill ? '' : 'fill-card '}${customStroke ? '' : 'stroke-primary/70'}`}
                />
              ) : (
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={node.shape === 'circle' ? node.height / 2 : node.shape === 'round' ? 16 : 9}
                  fill={customFill || undefined}
                  stroke={customStroke || undefined}
                  strokeWidth={1.5}
                  className={`${customFill ? '' : 'fill-card '}${customStroke ? '' : 'stroke-primary/70'}`}
                />
              )}
              <text
                x={cx}
                y={cy + 4}
                textAnchor="middle"
                fontSize={11.5}
                fontWeight={600}
                fill={customFill ? '#111827' : undefined}
                className={customFill ? undefined : 'fill-foreground'}
              >
                {node.label.length > 30 ? `${node.label.slice(0, 27)}…` : node.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function MermaidDiagramBlock({ code }: { code: string }) {
  const { resolvedTheme } = useTheme();
  const reactId = useId();
  const safeMarkerId = `lp-fc-arrow-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const cleanedCode = useMemo(() => sanitizeMermaidCode(code), [code]);
  const hasFallbackGraph = useMemo(() => parseFlowchartFallback(cleanedCode) !== null, [cleanedCode]);
  const [svg, setSvg] = useState<string | null>(null);
  const [useFallback, setUseFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const renderId = `lp-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${(mermaidSeq += 1)}`;
    setError(null);
    setUseFallback(false);

    void import('mermaid')
      .then(async (mod) => {
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: resolvedTheme === 'dark' ? 'dark' : 'default',
          fontFamily: '"DM Sans", "Manrope", system-ui, sans-serif',
        });
        const rendered = await mermaid.render(renderId, cleanedCode || code.trim());
        const cleanSvg = DOMPurify.sanitize(rendered.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
          FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'onfocus'],
        });
        if (!cancelled) {
          setSvg(cleanSvg);
          setUseFallback(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSvg(null);
          if (hasFallbackGraph) {
            setUseFallback(true);
            setError('Rendered with Fliky flowchart view.');
          } else {
            setError('Diagram syntax could not be rendered — showing source.');
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [code, cleanedCode, hasFallbackGraph, resolvedTheme, reactId]);

  const canPreview = Boolean(svg || (useFallback && hasFallbackGraph));

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="lp-ai-diagram" data-testid="ai-mermaid-block">
      <div className="lp-ai-code-head">
        <span>{useFallback ? 'Flowchart diagram' : 'Mermaid diagram'}</span>
        <div className="lp-ai-code-actions">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowSource((prev) => !prev)}
              className="lp-ai-code-btn"
            >
              {showSource ? <Eye size={12} /> : <Code2 size={12} />}
              {showSource ? 'Preview' : 'Source'}
            </button>
          )}
          <button type="button" onClick={handleCopy} className="lp-ai-code-btn">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      {svg && !showSource ? (
        <div
          className="lp-ai-diagram-canvas"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : useFallback && hasFallbackGraph && !showSource ? (
        <ReactFlowchartFallback code={cleanedCode} markerId={safeMarkerId} />
      ) : (
        <pre className="lp-ai-pre">
          <code>{code}</code>
        </pre>
      )}
      {error && <p className="lp-ai-diagram-note">{error}</p>}
    </div>
  );
}

function SafeSvgDiagramBlock({ code }: { code: string }) {
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  const sanitizedSvg = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return DOMPurify.sanitize(code.trim(), {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'style'],
      FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'onfocus', 'href', 'xlink:href'],
    });
  }, [code]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="lp-ai-diagram">
      <div className="lp-ai-code-head">
        <span>SVG diagram</span>
        <div className="lp-ai-code-actions">
          <button
            type="button"
            onClick={() => setShowSource((prev) => !prev)}
            className="lp-ai-code-btn"
          >
            {showSource ? <Eye size={12} /> : <Code2 size={12} />}
            {showSource ? 'Preview' : 'Source'}
          </button>
          <button type="button" onClick={handleCopy} className="lp-ai-code-btn">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      {sanitizedSvg && !showSource ? (
        <div
          className="lp-ai-diagram-canvas is-svg"
          dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
        />
      ) : (
        <pre className="lp-ai-pre">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const label = language || 'code';
  const isAscii = language === 'ascii' || language === 'diagram' || language === 'text';

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className={`lp-ai-code-wrap${isAscii ? ' is-ascii' : ''}`}>
      <div className="lp-ai-code-head">
        <span>{isAscii && language !== 'text' ? 'ASCII diagram' : label}</span>
        <button type="button" onClick={handleCopy} className="lp-ai-code-btn">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="lp-ai-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function InternalChatLink({
  href,
  isPdfDeepLink,
  children,
}: {
  href: string;
  isPdfDeepLink: boolean;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        void navigate({ href });
      }}
      className={isPdfDeepLink ? 'lp-ai-pdf-jump-chip' : 'lp-ai-link'}
    >
      {isPdfDeepLink && <FileText size={12} className="shrink-0" aria-hidden="true" />}
      <span>{children}</span>
      {isPdfDeepLink && <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />}
    </a>
  );
}

function AiQuizCard({ data }: { data: AiQuizData }) {
  const [selected, setSelected] = useState<Record<number, number>>({});
  const total = data.questions.length;
  const answeredCount = Object.keys(selected).length;
  const correctCount = data.questions.reduce(
    (acc, q, idx) => (selected[idx] === q.answer ? acc + 1 : acc),
    0,
  );

  return (
    <div className="lp-ai-genui lp-ai-quiz" data-testid="ai-quiz-card">
      <div className="lp-ai-genui-head">
        <span className="lp-ai-genui-title">
          <ListChecks size={13} aria-hidden="true" />
          {data.title ?? 'Quick Quiz'}
        </span>
        <div className="lp-ai-code-actions">
          <span className="lp-ai-genui-meta">
            {answeredCount}/{total} · {correctCount} right
          </span>
          {answeredCount > 0 && (
            <button
              type="button"
              className="lp-ai-code-btn"
              onClick={() => setSelected({})}
              aria-label="Reset quiz"
            >
              <RotateCcw size={11} />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="lp-ai-quiz-list">
        {data.questions.map((q, qIdx) => {
          const picked = selected[qIdx];
          const isAnswered = picked !== undefined;
          return (
            <div key={qIdx} className="lp-ai-quiz-q">
              <p className="lp-ai-quiz-stem">
                {total > 1 ? `${qIdx + 1}. ` : ''}
                {q.question}
              </p>
              <div className="lp-ai-quiz-opts">
                {q.options.map((opt, oIdx) => {
                  const isCorrect = oIdx === q.answer;
                  const isPicked = picked === oIdx;
                  const cls = [
                    'lp-ai-quiz-opt',
                    isAnswered && isCorrect ? 'is-correct' : '',
                    isAnswered && isPicked && !isCorrect ? 'is-wrong' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      className={cls}
                      disabled={isAnswered}
                      onClick={() => setSelected((prev) => ({ ...prev, [qIdx]: oIdx }))}
                    >
                      <span className="lp-ai-quiz-opt-key">
                        {String.fromCharCode(65 + oIdx)}
                      </span>
                      <span className="min-w-0 flex-1 text-left">{opt}</span>
                      {isAnswered && isCorrect && (
                        <CheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
                      )}
                      {isAnswered && isPicked && !isCorrect && (
                        <XCircle size={14} className="shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
              {isAnswered && q.explanation && (
                <p className="lp-ai-quiz-exp">{q.explanation}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AiFlashcardDeck({ data }: { data: AiFlashcardDeckData }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const total = data.cards.length;
  const safeIdx = Math.min(index, Math.max(0, total - 1));
  const card = data.cards[safeIdx];
  if (!card) return null;

  const step = (delta: number) => {
    setFlipped(false);
    setIndex((cur) => (cur + delta + total) % total);
  };

  return (
    <div className="lp-ai-genui lp-ai-flashcard" data-testid="ai-flashcard-deck">
      <div className="lp-ai-genui-head">
        <span className="lp-ai-genui-title">
          <Layers size={13} aria-hidden="true" />
          {data.title ?? 'Flashcards'}
        </span>
        <span className="lp-ai-genui-meta">
          {safeIdx + 1} / {total}
        </span>
      </div>

      <button
        type="button"
        className={`lp-ai-fc-surface${flipped ? ' is-flipped' : ''}`}
        onClick={() => setFlipped((prev) => !prev)}
        aria-pressed={flipped}
      >
        <span className="lp-ai-fc-side">{flipped ? 'Answer' : 'Question'}</span>
        <span className="lp-ai-fc-text">{flipped ? card.back : card.front}</span>
        <span className="lp-ai-fc-hint">Tap to {flipped ? 'see question' : 'reveal answer'}</span>
      </button>

      {total > 1 && (
        <div className="lp-ai-fc-nav">
          <button type="button" className="lp-ai-code-btn" onClick={() => step(-1)}>
            <ChevronLeft size={12} /> Prev
          </button>
          <button type="button" className="lp-ai-code-btn" onClick={() => step(1)}>
            Next <ChevronRight size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function getDefaultActionLabel(data: AiFrontendActionData): string {
  switch (data.action) {
    case 'toggle_theme':
      return 'Toggle theme';
    case 'set_theme':
      return data.value === 'dark'
        ? 'Switch to dark mode'
        : data.value === 'light'
          ? 'Switch to light mode'
          : 'Use system theme';
    case 'toggle_doodles':
      return data.value === false
        ? 'Turn doodles off'
        : data.value === true
          ? 'Turn doodles on'
          : 'Toggle doodles';
    case 'open_pdf_picker':
      return 'Find a PDF';
    case 'navigate':
      return `Open ${data.to ?? 'page'}`;
  }
}

function AiActionChip({ data }: { data: AiFrontendActionData }) {
  const { setTheme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [done, setDone] = useState(false);

  const runAction = () => {
    switch (data.action) {
      case 'toggle_theme':
        toggleTheme();
        break;
      case 'set_theme':
        if (data.value === 'light' || data.value === 'dark' || data.value === 'system') {
          setTheme(data.value);
        }
        break;
      case 'toggle_doodles': {
        const next =
          typeof data.value === 'boolean' ? data.value : !loadDoodlesEnabled();
        saveDoodlesEnabled(next);
        break;
      }
      case 'open_pdf_picker':
        dispatchOpenFlikyChat({ openPdfPicker: true });
        break;
      case 'navigate':
        if (data.to) void navigate({ href: data.to });
        break;
    }
    setDone(true);
    window.setTimeout(() => setDone(false), 1800);
  };

  return (
    <div className="lp-ai-action-wrap">
      <button
        type="button"
        className={`lp-ai-action-chip${done ? ' is-done' : ''}`}
        onClick={runAction}
        data-testid="ai-action-chip"
      >
        {done ? (
          <Check size={13} aria-hidden="true" />
        ) : (
          <Sparkles size={13} aria-hidden="true" />
        )}
        <span>{done ? 'Done' : (data.label ?? getDefaultActionLabel(data))}</span>
        {!done && data.action === 'navigate' && (
          <ArrowUpRight size={13} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

function AiPdfGeneratorCard({ code }: { code: string }) {
  const meta = useMemo(() => inferPdfMetaFromScript(code), [code]);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PyodidePdfResult | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const prevUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const handleGenerate = async () => {
    if (result) {
      setModalOpen(true);
      return;
    }
    if (loading) return;
    setLoading(true);
    setError(null);
    setStatus('Starting Python PDF builder…');
    try {
      const built = await generatePdfWithPyodide(code, (msg) => setStatus(msg));
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
      prevUrlRef.current = built.blobUrl;
      setResult(built);
      setStatus(null);
      setModalOpen(true);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : 'Could not generate PDF in browser.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  const sizeLabel = result
    ? `${result.pageCount} page${result.pageCount === 1 ? '' : 's'} · ${Math.max(1, Math.round(result.byteLength / 1024))} KB`
    : 'Runs locally via Pyodide';

  return (
    <div className="lp-ai-genui lp-ai-pdf-card" data-testid="ai-pdf-generator-card">
      <div className="lp-ai-genui-head">
        <span className="lp-ai-genui-title">
          <FileDown size={13} aria-hidden="true" />
          PDF Sheet Generator
        </span>
        <div className="lp-ai-code-actions">
          <button
            type="button"
            className="lp-ai-code-btn"
            onClick={() => setShowSource((prev) => !prev)}
          >
            {showSource ? <Eye size={12} /> : <Code2 size={12} />}
            {showSource ? 'Hide code' : 'Script'}
          </button>
          <button type="button" className="lp-ai-code-btn" onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold text-foreground">{meta.title}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {loading && status ? status : `${meta.filename} · ${sizeLabel}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
            {result ? 'Open PDF' : loading ? 'Building…' : 'Open PDF'}
          </button>
          {result && (
            <a
              href={result.blobUrl}
              download={result.filename}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              <Download size={12} />
              Download
            </a>
          )}
        </div>
      </div>

      {error && (
        <p className="border-t border-destructive/20 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          {error}
        </p>
      )}

      {showSource && (
        <pre className="lp-ai-pre border-t border-border">
          <code>{code}</code>
        </pre>
      )}

      {modalOpen &&
        result &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-3 backdrop-blur-xs sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${result.filename}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
          >
            <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-foreground">{meta.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {result.filename} · {sizeLabel}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={result.blobUrl}
                    download={result.filename}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
                  >
                    <Download size={13} />
                    Download PDF
                  </a>
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-foreground transition hover:bg-muted"
                    aria-label="Close PDF preview"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <iframe
                src={result.blobUrl}
                title={meta.title}
                className="min-h-0 w-full flex-1 bg-muted/40"
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

const markdownComponents: Components = {
  a({ href, children }) {
    const safe = sanitizeMarkdownUrl(href);
    if (!safe) return <span>{children}</span>;
    const internal = parseInternalResourceLink(safe);
    if (internal) {
      return (
        <InternalChatLink href={internal.href} isPdfDeepLink={internal.isPdfDeepLink}>
          {children}
        </InternalChatLink>
      );
    }
    const isExternal = safe.startsWith('http://') || safe.startsWith('https://');
    return (
      <a
        href={safe}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        className="lp-ai-link"
      >
        {children}
      </a>
    );
  },
  pre({ children }) {
    return <>{children}</>;
  },
  code({ className, children }) {
    const raw = String(children ?? '').replace(/\n$/, '');
    const match = /language-([a-zA-Z0-9_+-]+)/.exec(className ?? '');
    const lang = match?.[1]?.toLowerCase() ?? '';
    const isBlock = Boolean(match) || raw.includes('\n');

    if (!isBlock) {
      return <code className="lp-ai-inline-code">{raw}</code>;
    }
    if (lang === 'quiz') {
      const quiz = parseAiQuizBlock(raw);
      if (quiz) return <AiQuizCard data={quiz} />;
    }
    if (lang === 'flashcard' || lang === 'flashcards') {
      const deck = parseAiFlashcardBlock(raw);
      if (deck) return <AiFlashcardDeck data={deck} />;
    }
    if (lang === 'action') {
      const action = parseAiActionBlock(raw);
      if (action) return <AiActionChip data={action} />;
    }
    if (lang === 'pdf-py' || lang === 'python-pdf' || lang === 'pyodide-pdf') {
      return <AiPdfGeneratorCard code={raw} />;
    }
    if (lang === 'mermaid') {
      return <MermaidDiagramBlock code={raw} />;
    }
    if (lang === 'svg' || (raw.trim().startsWith('<svg') && raw.trim().endsWith('</svg>'))) {
      return <SafeSvgDiagramBlock code={raw} />;
    }
    return <CodeBlock language={lang} code={raw} />;
  },
  table({ children }) {
    return (
      <div className="lp-ai-table-wrap">
        <table>{children}</table>
      </div>
    );
  },
};

/** Safe Markdown + KaTeX + Mermaid + sanitized SVG + ASCII renderer for assistant replies. */
export const AiMarkdown = memo(function AiMarkdown({
  content,
  compact = false,
}: {
  content: string;
  compact?: boolean;
}) {
  const normalized = useMemo(() => normalizeAssistantMarkdown(content), [content]);
  return (
    <div className={`lp-ai-md${compact ? ' is-compact' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: 'ignore' }]]}
        components={markdownComponents}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
});

/** Staged ghost-load shimmer while waiting for an AI chat reply or analytics brief. */
export function AiGhostLoader({
  label = 'Thinking…',
  lines = 3,
  compact = false,
}: {
  label?: string;
  lines?: number;
  compact?: boolean;
}) {
  const widths = ['92%', '76%', '84%', '62%', '78%'];
  return (
    <div
      className={`lp-ai-ghost${compact ? ' is-compact' : ''}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="lp-ai-ghost-label">
        <span className="lp-ai-ghost-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span>{label}</span>
      </div>
      <div className="lp-ai-ghost-lines" aria-hidden="true">
        {Array.from({ length: lines }).map((_, idx) => (
          <span
            key={idx}
            className="lp-ai-ghost-bar"
            style={{
              width: widths[idx % widths.length],
              animationDelay: `${idx * 120}ms`,
            }}
          />
        ))}
      </div>
    </div>
  );
}
