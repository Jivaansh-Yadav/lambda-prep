import DOMPurify from 'dompurify';
import { Check, Code2, Copy, Eye } from 'lucide-react';
import { memo, useEffect, useId, useMemo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { normalizeAssistantMarkdown, sanitizeMarkdownUrl } from '@/lib/ai-markdown';
import { useTheme } from '@/lib/theme';

let mermaidSeq = 0;

function MermaidDiagramBlock({ code }: { code: string }) {
  const { resolvedTheme } = useTheme();
  const reactId = useId();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const renderId = `lp-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${(mermaidSeq += 1)}`;
    setError(null);

    void import('mermaid')
      .then(async (mod) => {
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: resolvedTheme === 'dark' ? 'dark' : 'default',
          fontFamily: '"DM Sans", "Manrope", system-ui, sans-serif',
        });
        const rendered = await mermaid.render(renderId, code.trim());
        const cleanSvg = DOMPurify.sanitize(rendered.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
          FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'onfocus'],
        });
        if (!cancelled) setSvg(cleanSvg);
      })
      .catch(() => {
        if (!cancelled) {
          setSvg(null);
          setError('Diagram syntax could not be rendered — showing source.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [code, resolvedTheme, reactId]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="lp-ai-diagram">
      <div className="lp-ai-code-head">
        <span>Mermaid diagram</span>
        <div className="lp-ai-code-actions">
          {svg && (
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

const markdownComponents: Components = {
  a({ href, children }) {
    const safe = sanitizeMarkdownUrl(href);
    if (!safe) return <span>{children}</span>;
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
        rehypePlugins={[rehypeKatex]}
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
