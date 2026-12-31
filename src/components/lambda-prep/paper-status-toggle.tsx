import { Check, Clock, Flag } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  PAPER_CHECKLIST_META,
  loadStudyCompanion,
  subscribeStudyCompanion,
  togglePaperChecklist,
  type PaperChecklistStatus,
} from '@/lib/study-companion';
import { playPopSound } from '@/lib/ui-sounds';

interface PaperStatusToggleProps {
  fileId: string;
  fileName?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Single perfectly round gradient circle toggle cycling study states locally:
 * Unmarked -> Will Do (blue gradient) -> In Progress (amber gradient) -> Done (green gradient) -> Unmarked.
 * Plays a crisp pop animation and subtle tactile pop sound on every click.
 */
export function PaperStatusToggle({
  fileId,
  fileName,
  compact = false,
  className = '',
}: PaperStatusToggleProps) {
  const [status, setStatus] = useState<PaperChecklistStatus | null>(null);
  const [popKey, setPopKey] = useState(0);

  useEffect(() => {
    const sync = () => {
      const next = loadStudyCompanion().checklist[fileId] ?? null;
      setStatus(next);
    };
    sync();
    return subscribeStudyCompanion(sync);
  }, [fileId]);

  const currentDesc = status
    ? status === 'done'
      ? 'Status: Done — click to clear status'
      : `Status: ${PAPER_CHECKLIST_META[status].label} — click to mark ${
          status === 'will_do' ? 'In Progress' : 'Done'
        }`
    : 'Study status: Not started — click to mark Will Do';

  const ariaLabel = fileName ? `${fileName}: ${currentDesc}` : currentDesc;

  const renderIcon = () => {
    if (status === 'done') {
      return <Check size={compact ? 12 : 13} strokeWidth={3.2} aria-hidden="true" />;
    }
    if (status === 'in_progress') {
      return <Clock size={compact ? 11.5 : 12.5} strokeWidth={2.8} aria-hidden="true" />;
    }
    if (status === 'will_do') {
      return <Flag size={compact ? 11 : 12} strokeWidth={2.5} fill="currentColor" aria-hidden="true" />;
    }
    return null;
  };

  return (
    <button
      type="button"
      className={`lp-status-icon-btn${compact ? ' is-compact' : ''}${status ? ` is-${status}` : ' is-empty'}${className ? ` ${className}` : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const next = togglePaperChecklist(fileId);
        setStatus(next);
        setPopKey((k) => k + 1);
        playPopSound(
          next === 'done'
            ? 'done'
            : next === 'in_progress'
              ? 'bright'
              : next === 'will_do'
                ? 'soft'
                : 'unmark',
        );
      }}
      onPointerDown={(e) => e.stopPropagation()}
      data-tooltip={currentDesc}
      aria-label={ariaLabel}
      aria-pressed={status !== null}
    >
      <span key={popKey} className={`lp-status-icon-inner${popKey > 0 ? ' is-pop' : ''}`}>
        {renderIcon()}
      </span>
      <span className="sr-only">{currentDesc}</span>
    </button>
  );
}
