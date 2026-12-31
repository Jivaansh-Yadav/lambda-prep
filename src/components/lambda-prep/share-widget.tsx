import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, FileText, Mail, MessageSquareText, Share2, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { DiscordIcon, RedditIcon, TelegramIcon, WhatsAppIcon } from '@/components/lambda-prep/brand-icons';
import { ShareQr } from '@/components/lambda-prep/share-qr';
import {
  ModalClose,
  ModalDescription,
  ModalRoot,
  ModalSurface,
  ModalTitle,
  ModalTrigger,
} from '@/components/lambda-prep/modal';

interface ShareWidgetProps {
  /** Fully-qualified, directly-shareable URL for this specific resource. */
  url: string;
  /** Resource name, used in pre-filled message templates and the email subject. */
  title: string;
  /** Optional class/section subtitle (e.g. "ICSE Class 10 · Physics"). */
  classLabel?: string | undefined;
  /** Icon-only trigger matching the surrounding CTA row (e.g. the PDF
   * viewer's fullscreen/open-in-Drive/download toolbar) instead of the
   * default labeled button. */
  compact?: boolean;
  /** Fired once per completed share action (link copied, a share target
   * opened, or the native share sheet accepted) — not on cancelled/failed
   * attempts. */
  onShare?: () => void;
  /** Optional callback fired when the share dialog opens or closes. */
  onOpenChange?: ((open: boolean) => void) | undefined;
}

/** Transient status hint shown inside the share dialog after a copy/share action. */
function useTransientHint(timeoutMs = 2600) {
  const [hint, setHint] = useState<{ message: string; ok: boolean } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  const show = (message: string, ok: boolean) => {
    setHint({ message, ok });
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { setHint(null); timerRef.current = null; }, timeoutMs);
  };
  return { hint, show };
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

type ShareTarget = {
  key: string;
  label: string;
  icon: ReactNode;
  className: string;
  href?: string;
  external?: boolean;
  onClick?: () => void;
};

function ShareTile({ target, onShare, children }: { target: ShareTarget; onShare: (() => void) | undefined; children: ReactNode }) {
  if (target.href) {
    return (
      <a
        className={target.className}
        href={target.href}
        {...(target.external ? { target: '_blank', rel: 'noreferrer' } : {})}
        onClick={() => onShare?.()}
      >
        {children}
      </a>
    );
  }
  return (
    <button type="button" className={target.className} onClick={target.onClick}>
      {children}
    </button>
  );
}

export function ShareWidget({
  url,
  title,
  classLabel,
  compact = false,
  onShare,
  onOpenChange,
}: ShareWidgetProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [msgCopied, setMsgCopied] = useState(false);
  const linkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (linkTimerRef.current) clearTimeout(linkTimerRef.current);
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
    };
  }, []);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const { hint, show } = useTransientHint();
  const [canNativeShare, setCanNativeShare] = useState(false);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  const cleanClass = classLabel?.trim();
  const classSuffix = cleanClass ? ` (${cleanClass})` : '';
  const message = t('share.messageTemplate')
    .replace('{name}', title)
    .replace('{classSuffix}', classSuffix)
    .replace('{url}', url);
  const emailSubject = t('share.emailSubject').replace('{name}', title);

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(url);
    show(ok ? t('share.copied') : t('share.copyFailed'), ok);
    if (ok) {
      setLinkCopied(true);
      if (linkTimerRef.current) clearTimeout(linkTimerRef.current);
      linkTimerRef.current = setTimeout(() => setLinkCopied(false), 1800);
      onShare?.();
    }
  };

  const handleCopyMessage = async () => {
    const ok = await copyToClipboard(message);
    show(ok ? t('share.messageCopied') : t('share.copyFailed'), ok);
    if (ok) {
      setMsgCopied(true);
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
      msgTimerRef.current = setTimeout(() => setMsgCopied(false), 1800);
      onShare?.();
    }
  };

  const handleDiscord = async () => {
    const ok = await copyToClipboard(message);
    show(ok ? t('share.discordHint') : t('share.copyFailed'), ok);
    if (ok) onShare?.();
  };

  const handleNativeShare = async () => {
    if (!navigator.share) return;
    try {
      await navigator.share({ title, text: message, url });
      onShare?.();
    } catch {
      // User cancelled or unsupported — stay open quietly.
    }
  };

  const heroTargets: ShareTarget[] = [
    {
      key: 'whatsapp',
      label: t('share.whatsapp'),
      icon: <WhatsAppIcon width={26} height={26} />,
      href: `https://wa.me/?text=${encodeURIComponent(message)}`,
      external: true,
      className: 'share-hero-btn share-hero-whatsapp',
    },
    {
      key: 'discord',
      label: t('share.discord'),
      icon: <DiscordIcon width={26} height={26} />,
      onClick: handleDiscord,
      className: 'share-hero-btn share-hero-discord',
    },
  ];

  const targets: ShareTarget[] = [
    {
      key: 'telegram',
      label: t('share.telegram'),
      icon: <TelegramIcon width={24} height={24} />,
      href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(message)}`,
      external: true,
      className: 'share-target-btn share-target-telegram',
    },
    {
      key: 'reddit',
      label: t('share.reddit'),
      icon: <RedditIcon width={24} height={24} />,
      href: `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(`${title}${classSuffix} — Lambda Prep`)}`,
      external: true,
      className: 'share-target-btn share-target-reddit',
    },
    {
      key: 'email',
      label: t('share.email'),
      icon: <Mail size={22} strokeWidth={2} />,
      href: `mailto:?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(message)}`,
      className: 'share-target-btn share-target-email',
    },
    {
      key: 'message',
      label: t('share.message'),
      icon: <MessageSquareText size={22} strokeWidth={2} />,
      href: `sms:?body=${encodeURIComponent(message)}`,
      className: 'share-target-btn share-target-message',
    },
  ];

  return (
    <div className="share-widget">
      <ModalRoot open={open} onOpenChange={handleOpenChange}>
        <ModalTrigger asChild>
          {compact ? (
            <button type="button" className="content-sandbox-fullscreen" aria-label={t('share.button')} title={t('share.button')}>
              <Share2 size={16} />
            </button>
          ) : (
            <button type="button" className="share-trigger-btn">
              <Share2 size={16} /> {t('share.button')}
            </button>
          )}
        </ModalTrigger>

        <ModalSurface
          overlayClassName="share-modal-backdrop"
          className="share-dialog"
          describedBy="share-dialog-description"
        >
          <ModalClose asChild>
            <button type="button" className="share-dialog-close" aria-label={t('nav.close')}>
              <X size={18} />
            </button>
          </ModalClose>

          <div className="share-dialog-grid">
            {/* Left column: promotional pitch, QR scan code, direct link */}
            <div className="share-col-left">
              <div className="share-col-intro">
                <ModalTitle>{t('share.title')}</ModalTitle>
                <ModalDescription id="share-dialog-description" className="share-dialog-description">
                  {t('share.description')}
                </ModalDescription>
              </div>

              <div className="share-link-card">
                <div className="share-qr-desktop-only">
                  <ShareQr url={url} title={title} />
                </div>

                <div className="share-link-row">
                  <input
                    className="share-link-input"
                    type="text"
                    readOnly
                    value={url}
                    aria-label={t('share.copyLink')}
                    onFocus={e => e.currentTarget.select()}
                  />
                  <button type="button" className="share-copy-btn" onClick={handleCopyLink}>
                    {linkCopied ? <Check size={15} /> : <Copy size={15} />}
                    {linkCopied ? t('share.copied') : t('share.copyLink')}
                  </button>
                </div>
              </div>
            </div>

            {/* Right column: file summary, promotional message body, share options */}
            <div className="share-col-right">
              <div className="share-file-card">
                <span className="share-file-icon" aria-hidden="true">
                  <FileText size={18} />
                </span>
                <div className="share-file-meta">
                  <span className="share-section-label">{t('share.filenameLabel')}</span>
                  <p className="share-file-name" title={title}>{title}</p>
                  {cleanClass && <p className="share-file-class">{cleanClass}</p>}
                </div>
              </div>

              <div className="share-message-card share-desktop-only-block">
                <div className="share-message-head">
                  <span className="share-section-label">{t('share.messagePreviewLabel')}</span>
                  <button
                    type="button"
                    className="share-msg-copy-btn"
                    onClick={handleCopyMessage}
                    data-testid="share-copy-message-btn"
                  >
                    {msgCopied ? <Check size={13} /> : <Copy size={13} />}
                    {msgCopied ? t('share.messageCopied') : t('share.copyMessage')}
                  </button>
                </div>
                <textarea
                  className="share-message-preview"
                  readOnly
                  rows={5}
                  value={message}
                  aria-label={t('share.messagePreviewLabel')}
                  onFocus={e => e.currentTarget.select()}
                />
              </div>

              <div className="share-options-group">
                <span className="share-section-label">{t('share.quickShare')}</span>
                <div className="share-hero-row">
                  {heroTargets.map(target => (
                    <ShareTile key={target.key} target={target} onShare={onShare}>
                      <span className="share-hero-icon">{target.icon}</span>
                      <span className="share-hero-label-target">{target.label}</span>
                    </ShareTile>
                  ))}
                </div>
              </div>

              <div className="share-options-group">
                <span className="share-section-label">{t('share.shareVia')}</span>
                <div className="share-targets-grid">
                  {targets.map(target => (
                    <span
                      key={target.key}
                      className={target.key === 'reddit' || target.key === 'message' ? 'share-secondary-desktop-only' : undefined}
                    >
                      <ShareTile target={target} onShare={onShare}>
                        <span className="share-target-icon">{target.icon}</span>
                        <span className="share-target-label">{target.label}</span>
                      </ShareTile>
                    </span>
                  ))}
                  {canNativeShare && (
                    <button type="button" className="share-target-btn share-target-more" onClick={handleNativeShare}>
                      <span className="share-target-icon"><Share2 size={22} strokeWidth={2} /></span>
                      <span className="share-target-label">{t('share.more')}</span>
                    </button>
                  )}
                </div>
              </div>

              <span className="share-hint" role="status" aria-live="polite">
                {hint && <>{hint.ok ? <Check size={13} /> : null} {hint.message}</>}
              </span>
            </div>
          </div>
        </ModalSurface>
      </ModalRoot>
    </div>
  );
}
