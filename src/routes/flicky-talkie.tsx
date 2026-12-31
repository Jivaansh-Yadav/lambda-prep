import { createFileRoute, Link } from '@tanstack/react-router';
import { BookOpen, MonitorPlay } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiChatPanel, type AiChatStarter } from '@/components/lambda-prep/ai-chat-panel';
import { BackLink } from '@/components/lambda-prep/back-link';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { Button } from '@/components/ui/button';
import { askFlickyTalkie, getFlickyTalkieStatus } from '@/lib/ai-chat-server';
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
import { pageHead } from '@/lib/lambda-prep';

export const Route = createFileRoute('/flicky-talkie')({
  head: () =>
    pageHead(
      'Flicky-Talkie',
      'Ask Flicky ICSE & ISC study questions, drag and drop PDFs, screenshots, or videos, and render LaTeX and diagrams — saved automagically on this device.',
      '/flicky-talkie',
    ),
  component: FlickyTalkiePage,
});

const STUDENT_STARTERS: readonly AiChatStarter[] = [
  {
    label: 'Explain Ohm’s Law with formula & diagram',
    prompt: 'Explain Ohm’s Law for ICSE Class 10 Physics with the LaTeX formula, a simple circuit diagram, a worked numerical, and where to practice it on Doxxmarks & Lambda Prep.',
  },
  {
    label: 'Draw Photosynthesis flowchart',
    prompt: 'Create a clear Mermaid flowchart explaining Photosynthesis (light & dark reactions) with the balanced chemical equation in LaTeX and helpful study links.',
  },
  {
    label: 'Compare ICSE vs ISC 2027 dates',
    prompt: 'Summarize the upcoming ICSE and ISC 2027 exam timetable highlights and suggest a smart revision strategy with clickable Lambda Prep timetable links.',
  },
  {
    label: 'Find papers & videos for Class 10',
    prompt: 'What subjects and resources are available on Lambda Prep for ICSE Class 10, how do I save PDFs offline for 30 days, and which Doxxmarks URL should I visit to learn topics?',
  },
];

function FlickyTalkiePage() {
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
            Flicky-Talkie<span className="text-primary">.</span>
          </h1>
          <p className="mt-0.5 hidden text-sm text-muted-foreground md:block">
            Chat with Flicky — drag &amp; drop multiple images, PDFs, videos, or notes for instant LaTeX and diagram help.
          </p>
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
        title="Flicky"
        subtitle="ICSE & ISC study mascot · drag & drop multiple files anytime"
        placeholder="Ask Flicky a doubt, paste a screenshot (Ctrl+V), or drag & drop PDFs, images, or videos…"
        starters={STUDENT_STARTERS}
        configured={configured}
        unconfiguredHint="Add NVIDIA_FLICKY_API_KEY in your server environment secrets to wake Flicky up."
        sendMessage={(messages, meta) =>
          askFlickyTalkie({ data: { messages, userId: meta?.userId ?? getOrCreateFlickyUserId() } })
        }
      />
    </main>
  );
}
