import { useEffect, useState } from 'react';
import { AiChatPanel, type AiChatStarter } from '@/components/lambda-prep/ai-chat-panel';
import { askAdminAiChat, getAdminAiStatus } from '@/lib/ai-chat-server';
import { STREAM_MODEL_IDS } from '@/lib/ai-markdown';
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
  const [preferredModel, setPreferredModel] = useState<string>('auto');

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
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-3 py-2 text-xs">
        <span className="font-semibold text-foreground">Admin AI Model Override:</span>
        <select
          value={preferredModel}
          onChange={(e) => setPreferredModel(e.target.value)}
          className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          aria-label="Select admin AI model"
        >
          <option value="auto">Auto (Super VL → GPT-OSS 120B)</option>
          <option value={STREAM_MODEL_IDS.nimSuperVl}>Nemotron 3.5 Super VL (Vision + Context)</option>
          <option value={STREAM_MODEL_IDS.groqStrong}>GPT-OSS 120B (Fast Coding)</option>
          <option value={STREAM_MODEL_IDS.groqFast}>GPT-OSS 20B (Quick Checks)</option>
          <option value={STREAM_MODEL_IDS.nimLightning}>Nemotron 3.5 Lightning (Fast NIM)</option>
        </select>
      </div>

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
        preferredModel={preferredModel}
        onChangePreferredModel={setPreferredModel}
        sendMessage={(messages) =>
          askAdminAiChat({ data: { messages, analytics, selectedFiles } })
        }
        streamMessage={(messages, onUpdate, meta) =>
          streamAiChatRequest({
            endpoint: ADMIN_STREAM_ENDPOINT,
            body: {
              messages,
              analytics,
              selectedFiles,
              routeMode: 'admin',
              preferredModel: preferredModel !== 'auto' ? preferredModel : undefined,
              excludeModels: meta?.excludeModels,
              escalate: meta?.escalate,
            },
            onUpdate,
            onStatus: meta?.onStatus,
            onSources: meta?.onSources,
          })
        }
      />
    </div>
  );
}
