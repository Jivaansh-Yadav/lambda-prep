import { createFileRoute, Link } from '@tanstack/react-router';
import { BookOpen, MonitorPlay } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiChatPanel, type AiChatStarter } from '@/components/lambda-prep/ai-chat-panel';
import { BackLink } from '@/components/lambda-prep/back-link';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { Button } from '@/components/ui/button';
import { buildAiPageContext, getActiveStudyPdf } from '@/lib/active-pdf-context';
import { askFlickyTalkie, getFlickyTalkieStatus } from '@/lib/ai-chat-server';
import { FLICKY_STREAM_ENDPOINT, streamAiChatRequest } from '@/lib/ai-stream-client';
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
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

const STUDENT_STARTERS: readonly AiChatStarter[] = [
  {
    label: 'Explain Ohm’s Law with formula & diagram',
    prompt: 'Explain Ohm’s Law for ICSE Class 10 Physics with the LaTeX formula, a simple circuit diagram, a worked numerical, and Doxxmarks/Lambda Prep links.',
  },
  {
    label: 'Draw Photosynthesis flowchart',
    prompt: 'Create a Mermaid flowchart for Photosynthesis (light & dark reactions) with the balanced chemical equation in LaTeX.',
  },
  {
    label: 'Find papers & videos for Class 10',
    prompt: 'Where can I find ICSE Class 10 papers on Lambda Prep and videos/quizzes on Doxxmarks?',
  },
  {
    label: 'Quick revision checklist',
    prompt: 'Give me a short, high-yield board exam revision checklist with Lambda Prep and Doxxmarks links.',
  },
];

function FlikyTalkiePage() {
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getFlickyTalkieStatus()
      .then((res) => {
        if (!cancelled) {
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
    <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-2 px-3 pt-2.5 pb-10 sm:gap-3 sm:px-6 sm:pt-5 sm:pb-14">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:items-end sm:gap-3">
        <div>
          <BackLink to="/" label="Back to home" />
          <h1 className="mt-0.5 text-xl font-bold tracking-tight text-foreground sm:mt-1 sm:text-3xl">
            Fliky Talkie<span className="text-primary">.</span>
          </h1>
        </div>

        <div className="hidden flex-wrap items-center gap-2 md:flex">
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
        starters={STUDENT_STARTERS}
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
            timeoutMs: 32_000,
          })
        }
      />
    </main>
  );
}
