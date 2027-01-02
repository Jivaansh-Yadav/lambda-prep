import { createFileRoute, Link } from '@tanstack/react-router';
import { BookOpen, FileText, MonitorPlay } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiChatPanel } from '@/components/lambda-prep/ai-chat-panel';
import { BackLink } from '@/components/lambda-prep/back-link';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { Button } from '@/components/ui/button';
import { buildAiPageContext, getActiveStudyPdf } from '@/lib/active-pdf-context';
import { askFlickyTalkie, getFlickyTalkieStatus } from '@/lib/ai-chat-server';
import { FLICKY_STREAM_ENDPOINT, streamAiChatRequest } from '@/lib/ai-stream-client';
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
import { FLIKY_PROMPT_STARTERS } from '@/lib/fliky-starters';
import { readCachedFlikyStatus, writeCachedFlikyStatus } from '@/lib/fliky-status-cache';
import { pageHead } from '@/lib/lambda-prep';

export const Route = createFileRoute('/fliky-talkie')({
  head: () =>
    pageHead(
      'Fliky Talkie',
      'Ask Fliky ICSE & ISC doubts with LaTeX, diagrams, and file attachments.',
      '/fliky-talkie',
    ),
  component: FlikyTalkiePage,
});

function FlikyTalkiePage() {
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    const cached = readCachedFlikyStatus();
    if (cached !== null) {
      setConfigured(cached);
      return;
    }
    let cancelled = false;
    void getFlickyTalkieStatus()
      .then((res) => {
        if (!cancelled) {
          writeCachedFlikyStatus(res.configured);
          setConfigured(res.configured);
        }
      })
      .catch(() => {
        if (!cancelled) setConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="hub-page container flex flex-col gap-3 pb-10 sm:gap-4 sm:pb-14">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:items-end sm:gap-3">
        <div>
          <BackLink to="/" label="Back to home" />
          <div className="mt-0.5 flex flex-wrap items-center gap-2.5 sm:mt-1">
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-3xl">
              Fliky Talkie<span className="text-primary">.</span>
            </h1>
            {configured === false && (
              <span
                className="lp-fliky-ready-badge is-offline"
                data-testid="fliky-status-badge"
              >
                <span className="lp-fliky-ready-dot" aria-hidden="true" />
                Setup needed
              </span>
            )}
          </div>
        </div>

        <div className="hidden flex-wrap items-center gap-2 md:flex">
          <Button asChild size="sm" variant="outline" className="border-border bg-card text-foreground hover:bg-muted">
            <Link to="/fliky-talkie/pdf">
              <FileText size={14} /> Saved PDFs
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="border-primary/30 bg-primary/8 text-primary hover:bg-primary/14 hover:text-primary">
            <Link to="/resources">
              <BookOpen size={14} /> Browse resources
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="doxxmarks-btn">
            <DoxxmarksLink entry="lp" board="ICSE">
              <MonitorPlay size={14} /> Open Doxxmarks
            </DoxxmarksLink>
          </Button>
        </div>
      </div>

      <AiChatPanel
        scope="flicky"
        variant="full"
        title="Fliky"
        placeholder="Ask Fliky a doubt"
        starters={FLIKY_PROMPT_STARTERS}
        configured={configured}
        unconfiguredHint="Add NVIDIA_FLICKY_API_KEY in server secrets to wake Fliky up."
        sendMessage={(messages, meta) =>
          askFlickyTalkie({
            data: {
              messages,
              userId: meta?.userId ?? getOrCreateFlickyUserId(),
              pageContext: buildAiPageContext('/fliky-talkie', getActiveStudyPdf()),
            },
          })
        }
        streamMessage={(messages, onUpdate, meta) =>
          streamAiChatRequest({
            endpoint: FLICKY_STREAM_ENDPOINT,
            body: {
              messages,
              userId: meta?.userId ?? getOrCreateFlickyUserId(),
              pageContext: buildAiPageContext('/fliky-talkie', getActiveStudyPdf()),
            },
            onUpdate,
            onStatus: meta?.onStatus,
            onSources: meta?.onSources,
            timeoutMs: 95_000,
          })
        }
      />
    </main>
  );
}
