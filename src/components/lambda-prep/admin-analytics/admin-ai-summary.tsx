import { Check, Copy, MessageSquareText, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiGhostLoader, AiMarkdown } from '@/components/lambda-prep/ai-markdown';
import { Button } from '@/components/ui/button';
import { generateAdminAnalyticsSummary, getAdminAiStatus } from '@/lib/ai-chat-server';
import { formatExactAdminAiError } from '@/lib/ai-error-format';
import type { AdminAnalyticsContextPayload } from '@/lib/ai-types';
import { loadCachedAdminSummary, saveCachedAdminSummary } from '@/lib/chat-storage';
import { ADMIN_TONE_STYLES, AdminPanel } from './admin-ui';

export function AdminAiSummaryCard({
  analytics,
  dataReady,
  onAskAi,
}: {
  analytics: AdminAnalyticsContextPayload;
  dataReady: boolean;
  onAskAi: () => void;
}) {
  const cacheKey = `${analytics.rangeLabel}`;
  const [summary, setSummary] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = loadCachedAdminSummary(cacheKey);
    if (cached) {
      setSummary(cached.text);
      setUpdatedAt(cached.createdAt);
    } else {
      setSummary(null);
      setUpdatedAt(null);
    }
    void getAdminAiStatus()
      .then((res) => {
        if (!cancelled) setConfigured(res.configured);
      })
      .catch(() => {
        if (!cancelled) setConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey]);

  const handleGenerate = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await generateAdminAnalyticsSummary({ data: { analytics } });
      if (res.ok && res.reply) {
        setSummary(res.reply);
        setUpdatedAt(new Date().toISOString());
        saveCachedAdminSummary(cacheKey, res.reply);
      } else {
        setError(formatExactAdminAiError(res.errorMessage ?? 'Could not generate analytics summary.'));
      }
    } catch (err) {
      setError(formatExactAdminAiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    if (!summary) return;
    void navigator.clipboard?.writeText(summary).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <AdminPanel tone="violet" className="lp-admin-ai-summary">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.violet.iconBg}`}
          >
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-foreground">AI Analytics Brief</h3>
            <p className="text-xs text-muted-foreground">
              {analytics.rangeLabel}
              {updatedAt
                ? ` · Updated ${new Date(updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
                : ' · Generates an executive brief from the live snapshot'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {summary && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopy}
              className="h-8 gap-1.5 rounded-lg text-xs"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAskAi}
            className="h-8 gap-1.5 rounded-lg text-xs"
          >
            <MessageSquareText size={13} />
            Ask AI Chat
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleGenerate()}
            disabled={loading || !dataReady}
            className="h-8 gap-1.5 rounded-lg text-xs"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            {loading ? 'Analyzing…' : summary ? 'Refresh brief' : 'Generate brief'}
          </Button>
        </div>
      </div>

      <div className="mt-4">
        {loading ? (
          <AiGhostLoader label="Summarizing traffic, study rhythm & watchlist…" lines={4} />
        ) : error ? (
          <p className="lp-ai-error-banner">
            {error}
          </p>
        ) : summary ? (
          <AiMarkdown content={summary} />
        ) : configured === false ? (
          <p className="text-sm text-muted-foreground">
            Add <code className="lp-ai-inline-code">NVIDIA_ADMIN_API_KEY</code> to your server environment secrets to generate executive summaries here.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Click <strong>Generate brief</strong> for concise bullet points covering key analytics, the core root problem, and quick next steps for {analytics.rangeLabel} — analytics only, no code files.
          </p>
        )}
      </div>
    </AdminPanel>
  );
}
