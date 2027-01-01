import { useEffect, useState } from 'react';
import { AiChatPanel, type AiChatStarter } from '@/components/lambda-prep/ai-chat-panel';
import { askAdminAiChat, getAdminAiStatus } from '@/lib/ai-chat-server';
import { ADMIN_STREAM_ENDPOINT, streamAiChatRequest } from '@/lib/ai-stream-client';
import type { AdminAnalyticsContextPayload } from '@/lib/ai-types';

const ADMIN_STARTERS: readonly AiChatStarter[] = [
  {
    label: 'Diagnose D1 quota & high-write tables',
    prompt: 'Review our D1 quota guardrails in AGENTS.md and schema v6, and explain our live 24h read/write usage and what to optimize if it climbs.',
  },
  {
    label: 'Explain the live Google Drive Sync & Cross-Sync',
    prompt: 'Explain how the 3-section Google Drive Sync, RFC 1321 MD5 hashing, and Cross-Sync workflow work according to the wiki docs, with a Mermaid diagram.',
  },
  {
    label: 'Summarize current analytics anomalies',
    prompt: 'Analyze the live analytics snapshot (traffic, engagement, bounce rate, Fliky Talkie student prompts, open reports, MD5 coverage) and flag the top 3 issues or opportunities.',
  },
  {
    label: 'Where are PDF caching & offline TTLs handled?',
    prompt: 'Walk me through the offline PDF storage vs chunk cache architecture (30-day saved vs 7-day recent TTL) and which files/modules own them.',
  },
];

export function AdminAiChatPanel({
  analytics,
}: {
  analytics: AdminAnalyticsContextPayload;
}) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [docCount, setDocCount] = useState<number>(0);
  const [availableFiles, setAvailableFiles] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getAdminAiStatus()
      .then((res) => {
        if (!cancelled) {
          setConfigured(res.configured);
          setDocCount(res.docCount ?? 0);
          setAvailableFiles(res.availableContextFiles ?? []);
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
    <AiChatPanel
      scope="admin"
      variant="full"
      title="Fliky (Admin)"
      subtitle={
        docCount > 0
          ? `${docCount} docs · Repo tree · GitHub raw${selectedFiles.length > 0 ? ` (${selectedFiles.length} pinned)` : ''} · ${analytics.rangeLabel}`
          : `Docs + ${analytics.rangeLabel} snapshot`
      }
      placeholder="Ask Fliky about code, D1, or analytics"
      starters={ADMIN_STARTERS}
      configured={configured}
      unconfiguredHint="Add NVIDIA_ADMIN_API_KEY in server secrets to enable Admin Fliky."
      availableContextFiles={availableFiles}
      selectedContextFiles={selectedFiles}
      onChangeSelectedContextFiles={setSelectedFiles}
      sendMessage={(messages) =>
        askAdminAiChat({ data: { messages, analytics, selectedFiles } })
      }
      streamMessage={(messages, onUpdate, meta) =>
        streamAiChatRequest({
          endpoint: ADMIN_STREAM_ENDPOINT,
          body: { messages, analytics, selectedFiles },
          onUpdate,
          onStatus: meta?.onStatus,
          onSources: meta?.onSources,
        })
      }
    />
  );
}
