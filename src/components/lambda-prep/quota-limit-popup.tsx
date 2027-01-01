import { useEffect, useState } from 'react';
import { AlertTriangle, Clock, Database, ServerCrash, ShieldAlert, X } from 'lucide-react';
import {
  QUOTA_BREACH_EVENT,
  evaluateQuotaLimits,
  loadQuotaStatusForSession,
  type PublicQuotaStatus,
} from '@/lib/quota-status';

const DISMISS_SESSION_KEY = 'lp:quota-popup-dismissed:v1';

function buildDismissSignature(status: PublicQuotaStatus): string {
  const evalResult = evaluateQuotaLimits(status);
  return `${status.todayUtcDay}:${evalResult.breachedTargets.join(',')}`;
}

export function QuotaLimitMonitor({ enabled }: { enabled: boolean }) {
  const [status, setStatus] = useState<PublicQuotaStatus | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let cancelled = false;

    const handleStatus = (nextStatus: PublicQuotaStatus) => {
      if (cancelled) return;
      setStatus(nextStatus);
      const evaluation = evaluateQuotaLimits(nextStatus);
      if (!evaluation.anyLimitHit) return;

      const sig = buildDismissSignature(nextStatus);
      try {
        if (window.sessionStorage.getItem(DISMISS_SESSION_KEY) === sig) {
          return;
        }
      } catch {
        // Ignore sessionStorage restrictions.
      }
      setOpen(true);
    };

    void loadQuotaStatusForSession().then(({ status: bootStatus }) => {
      handleStatus(bootStatus);
    });

    const onBreachEvent = (event: Event) => {
      const custom = event as CustomEvent<PublicQuotaStatus>;
      if (custom.detail) {
        handleStatus(custom.detail);
      }
    };

    window.addEventListener(QUOTA_BREACH_EVENT, onBreachEvent as EventListener);
    return () => {
      cancelled = true;
      window.removeEventListener(QUOTA_BREACH_EVENT, onBreachEvent as EventListener);
    };
  }, [enabled]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status]);

  function dismiss() {
    if (status && typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(DISMISS_SESSION_KEY, buildDismissSignature(status));
      } catch {
        // Ignore storage errors.
      }
    }
    setOpen(false);
  }

  if (!open || !status) return null;

  const summary = evaluateQuotaLimits(status);
  if (!summary.anyLimitHit) return null;

  const dbHit = summary.d1WritesHit || summary.d1ReadsHit;
  const serverHit = summary.serverLimitHit;

  return (
    <div
      className="lp-quota-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="lp-quota-title"
      aria-describedby="lp-quota-desc"
      data-testid="quota-limit-popup"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="lp-quota-card">
        <div className="lp-quota-shimmer-bar" aria-hidden="true" />
        <button
          type="button"
          className="lp-quota-close"
          onClick={dismiss}
          aria-label="Close daily quota notice"
        >
          <X size={16} />
        </button>

        <div className="lp-quota-hero">
          <div className="lp-quota-orbit" aria-hidden="true">
            <span className="lp-quota-ring" />
            <span className="lp-quota-emblem">
              {serverHit ? <ServerCrash size={22} /> : <AlertTriangle size={22} />}
            </span>
          </div>
          <div className="lp-quota-headings">
            <span className="lp-quota-eyebrow">
              <ShieldAlert size={12} aria-hidden="true" />
              Daily Quota Reached
            </span>
            <h2 id="lp-quota-title" className="lp-quota-title">
              {summary.headline}
            </h2>
            <p id="lp-quota-desc" className="lp-quota-desc">
              {summary.subtext}
            </p>
          </div>
        </div>

        <div className="lp-quota-meters">
          <div className={`lp-quota-meter${summary.d1WritesHit ? ' is-hit' : ''}`}>
            <div className="lp-quota-meter-head">
              <span className="lp-quota-meter-label">
                <Database size={13} aria-hidden="true" />
                Database writes
              </span>
              <span className="lp-quota-meter-val">
                {status.d1.configured
                  ? `${status.d1.rowsWritten.toLocaleString()} / ${status.d1.writesLimit.toLocaleString()} (${status.d1.writesPct.toFixed(0)}%)`
                  : summary.d1WritesHit
                    ? 'Limit reached'
                    : 'Healthy'}
              </span>
            </div>
            <div className="lp-quota-bar" aria-hidden="true">
              <div
                className="lp-quota-bar-fill"
                style={{
                  width: `${summary.d1WritesHit ? 100 : Math.max(2, status.d1.writesPct)}%`,
                }}
              />
            </div>
          </div>

          <div className={`lp-quota-meter${summary.d1ReadsHit ? ' is-hit' : ''}`}>
            <div className="lp-quota-meter-head">
              <span className="lp-quota-meter-label">
                <Database size={13} aria-hidden="true" />
                Database reads
              </span>
              <span className="lp-quota-meter-val">
                {status.d1.configured
                  ? `${status.d1.rowsRead.toLocaleString()} / ${status.d1.readsLimit.toLocaleString()} (${status.d1.readsPct.toFixed(0)}%)`
                  : summary.d1ReadsHit
                    ? 'Limit reached'
                    : 'Healthy'}
              </span>
            </div>
            <div className="lp-quota-bar" aria-hidden="true">
              <div
                className="lp-quota-bar-fill"
                style={{
                  width: `${summary.d1ReadsHit ? 100 : Math.max(2, status.d1.readsPct)}%`,
                }}
              />
            </div>
          </div>

          <div className={`lp-quota-meter${serverHit ? ' is-hit' : ''}`}>
            <div className="lp-quota-meter-head">
              <span className="lp-quota-meter-label">
                <ServerCrash size={13} aria-hidden="true" />
                Server invocations
              </span>
              <span className="lp-quota-meter-val">
                {status.server.configured || serverHit
                  ? `${status.server.requests.toLocaleString()} / ${status.server.requestsLimit.toLocaleString()} (${Math.min(100, status.server.quotaPct).toFixed(0)}%)`
                  : 'Healthy'}
              </span>
            </div>
            <div className="lp-quota-bar" aria-hidden="true">
              <div
                className="lp-quota-bar-fill"
                style={{
                  width: `${serverHit ? 100 : Math.max(2, status.server.quotaPct)}%`,
                }}
              />
            </div>
          </div>
        </div>

        <div className="lp-quota-footer">
          <div className="lp-quota-reset">
            <Clock size={13} aria-hidden="true" />
            <span>
              Resets in <strong>{status.resetCountdownLabel}</strong> (00:00 UTC)
              {dbHit && !serverHit ? ' · Read-only / cached mode active' : ''}
            </span>
          </div>
          <button type="button" className="lp-quota-cta" onClick={dismiss}>
            Continue anyway
          </button>
        </div>
      </div>
    </div>
  );
}
