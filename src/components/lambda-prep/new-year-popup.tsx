import { Link, useRouterState } from "@tanstack/react-router";
import {
  ArrowRight,
  Bookmark,
  Gift,
  HardDrive,
  MonitorPlay,
  PenTool,
  Sparkles,
  Timer,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LambdaMascot } from "@/components/lambda-prep/lambda-mascot";
import { ModalClose, ModalRoot, ModalSurface, ModalTitle } from "@/components/lambda-prep/modal";
import {
  NEW_YEAR_2027_POPUP_COOKIE_NAME,
  NEW_YEAR_2027_POPUP_STORAGE_KEY,
  buildNewYearDoxxmarksUrl,
  shouldShowNewYear2027Popup,
} from "@/lib/new-year-popup";
import { recordDoxxmarksClick } from "@/lib/outbound-tracking";
import { playPopSound } from "@/lib/ui-sounds";

const GIFT_HIGHLIGHTS = [
  {
    icon: PenTool,
    title: "Pen & Scratchpad",
    detail: "Annotate PDFs smoothly with color wheel & rough-work canvas.",
  },
  {
    icon: Timer,
    title: "Fliky Focus Timer",
    detail: "Countdown tiles, flip digits, and tactile sound feedback.",
  },
  {
    icon: HardDrive,
    title: "30-Day Offline",
    detail: "Saved PDFs stay ready a full month, plus 7-day recent reads.",
  },
  {
    icon: Bookmark,
    title: "Progress & Dates",
    detail: "Track paper status alongside 2027 board timetables.",
  },
] as const;

export function NewYear2027Card({
  onClose,
  asPage = false,
  angry = false,
  angryShake = false,
  angryMessage,
}: {
  onClose?: () => void;
  asPage?: boolean;
  angry?: boolean;
  angryShake?: boolean;
  angryMessage?: string;
}) {
  const doxxmarksHref = buildNewYearDoxxmarksUrl();

  return (
    <div className={`ny27-card${asPage ? " is-page" : ""}${angry ? " is-angry" : ""}${angryShake ? " is-angry-shake" : ""}`}>
      {/* Surrounding decorative festive drops framing the New Year present */}
      <div className="ny27-drops-frame" aria-hidden="true">
        <span className="ny27-drop d1" />
        <span className="ny27-drop d2" />
        <span className="ny27-drop d3" />
        <span className="ny27-drop d4" />
        <span className="ny27-drop d5" />
        <span className="ny27-drop d6" />
        <span className="ny27-drop d7" />
        <span className="ny27-drop d8" />
        <span className="ny27-drop d9" />
        <span className="ny27-drop d10" />
        <span className="ny27-drop d11" />
        <span className="ny27-drop d12" />
      </div>

      {/* Subtle decorative festive sparks */}
      <div className="ny27-confetti" aria-hidden="true">
        <span className="ny27-spark s1" />
        <span className="ny27-spark s2" />
        <span className="ny27-spark s3" />
        <span className="ny27-spark s4" />
        <span className="ny27-spark s5" />
        <span className="ny27-spark s6" />
        <span className="ny27-spark s7" />
        <span className="ny27-spark s8" />
      </div>

      {!asPage && onClose && (
        <ModalClose
          aria-label="Close New Year greeting"
          className="ny27-close-btn"
          onClick={() => {
            playPopSound("soft");
            onClose();
          }}
        >
          <X size={16} />
        </ModalClose>
      )}

      {/* Fliky New Year Greeting Row */}
      <div className="ny27-splash-row">
        <div className={`ny27-mascot-wrap${angry ? " is-angry" : ""}`}>
          <LambdaMascot size={74} mood={angry ? "angry" : "excited"} trackPointer />
        </div>
        <div className={`ny27-speech-cloud${angry ? " is-angry" : ""}`}>
          <span className="ny27-speech-arrow" aria-hidden="true" />
          <span className="ny27-speech-name">{angry ? "Fliky · hey!" : "Fliky"}</span>
          <p className="ny27-speech-line">
            {angry
              ? (angryMessage ?? "Hey! Mouse back inside — don't leave before grabbing your New Year gift!")
              : "Happy New Year 2027! Fresh updates dropped just for you."}
          </p>
        </div>
      </div>

      <div className="ny27-hero">
        <span className="ny27-badge">
          <Gift size={13} aria-hidden="true" />
          <span>New Year Gift · 2027</span>
        </span>
        {asPage ? (
          <h1 className="ny27-title">
            Happy New Year <span>2027</span>.
          </h1>
        ) : (
          <ModalTitle className="ny27-title">
            Happy New Year <span>2027</span>.
          </ModalTitle>
        )}
        <p className="ny27-subtitle ny27-hide-mobile">
          Upgraded all month as a <strong>New Year present</strong> — faster studying, cleaner tools, zero clutter.
        </p>
      </div>

      <div className="ny27-gift-grid" role="list" aria-label="What is new in Lambda Prep">
        {GIFT_HIGHLIGHTS.map(({ icon: Icon, title, detail }) => (
          <div key={title} className="ny27-gift-item" role="listitem">
            <span className="ny27-gift-icon" aria-hidden="true">
              <Icon size={15} />
            </span>
            <div className="min-w-0">
              <p className="ny27-gift-title">{title}</p>
              <p className="ny27-gift-detail ny27-hide-mobile">{detail}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Doxxmarks Quiz & Practice Callout */}
      <div className="ny27-doxxmarks-box">
        <div className="ny27-doxxmarks-copy">
          <p className="ny27-doxxmarks-eyebrow">
            <Sparkles size={12} aria-hidden="true" />
            Practice on Doxxmarks
          </p>
          <p className="ny27-doxxmarks-text ny27-hide-mobile">
            Real quiz-mode tests &amp; practice questions to walk into 2027 exams confident.
          </p>
        </div>
        <a
          href={doxxmarksHref}
          target="_blank"
          rel="noopener noreferrer"
          className="ny27-doxxmarks-cta"
          onClick={() => {
            playPopSound("bright");
            recordDoxxmarksClick("new-year-2027", { board: "ICSE" });
          }}
        >
          <MonitorPlay size={15} aria-hidden="true" />
          <span>Try Doxxmarks</span>
          <ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>

      <div className="ny27-footer">
        <Link
          to="/resources"
          className="ny27-secondary-link ny27-hide-mobile"
          onClick={() => {
            playPopSound("soft");
            onClose?.();
          }}
        >
          Explore resources <ArrowRight size={13} aria-hidden="true" />
        </Link>
        {!asPage && onClose && (
          <button
            type="button"
            className="ny27-dismiss-btn"
            onClick={() => {
              playPopSound("soft");
              onClose();
            }}
          >
            Continue
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Site-wide New Year 2027 popup.
 * Triggers once per user from 1 Jan 2027 through Sunday 10 Jan 2027, or when
 * `?previewNewYear=1` is present in the URL for previewing beforehand.
 */
export function NewYear2027Popup() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const [open, setOpen] = useState(false);
  const [isAngryOutside, setIsAngryOutside] = useState(false);
  const [angryShake, setAngryShake] = useState(false);
  const [angryClickMsg, setAngryClickMsg] = useState<string | undefined>(undefined);
  const shakeTimerRef = useRef<number | null>(null);
  const cardWrapRef = useRef<HTMLDivElement | null>(null);

  const triggerOutsideClickAnger = () => {
    setIsAngryOutside(true);
    setAngryClickMsg("Hey! Clicking outside won't close me — tap Continue when you're ready!");
    setAngryShake(false);
    // Re-trigger CSS shake cleanly even on repeated outside clicks.
    window.requestAnimationFrame(() => setAngryShake(true));
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = window.setTimeout(() => {
      setAngryShake(false);
    }, 520);
    playPopSound("soft");
  };

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    };
  }, []);

  const isSuppressedRoute =
    pathname.startsWith("/admin") ||
    pathname.startsWith("/timetables") ||
    pathname === "/offline" ||
    pathname === "/new-year";

  useEffect(() => {
    if (typeof window === "undefined" || isSuppressedRoute) {
      setOpen(false);
      return;
    }

    const preview = (() => {
      try {
        return new URLSearchParams(searchStr || window.location.search).get("previewNewYear") === "1";
      } catch {
        return false;
      }
    })();

    const readSeenValue = (): string | null => {
      try {
        const ls = window.localStorage.getItem(NEW_YEAR_2027_POPUP_STORAGE_KEY);
        if (ls) return ls;
      } catch {
        // ignore storage errors
      }
      try {
        const prefix = `${NEW_YEAR_2027_POPUP_COOKIE_NAME}=`;
        const match = document.cookie
          .split(";")
          .map((c) => c.trim())
          .find((c) => c.startsWith(prefix));
        if (match) return decodeURIComponent(match.slice(prefix.length));
      } catch {
        // ignore cookie errors
      }
      return null;
    };

    const check = () => {
      const nowMs = Date.now();
      const lastShownRaw = readSeenValue();
      if (shouldShowNewYear2027Popup(lastShownRaw, nowMs, { preview })) {
        setOpen(true);
      }
    };

    check();
    // Re-check periodically so a tab kept open across Dec 31 midnight transitions onto 1 Jan 2027.
    const id = window.setInterval(check, 60 * 1000);
    return () => window.clearInterval(id);
  }, [isSuppressedRoute, searchStr]);

  // Make Fliky playfully angry whenever the user hovers outside the popup card.
  useEffect(() => {
    if (!open || typeof window === "undefined") {
      setIsAngryOutside(false);
      return;
    }
    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const card = cardWrapRef.current?.querySelector(".ny27-card");
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      setIsAngryOutside(!inside);
      if (inside) {
        setAngryClickMsg(undefined);
      }
    };
    const handleWindowLeave = () => setIsAngryOutside(true);

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("pointerleave", handleWindowLeave);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", handleWindowLeave);
    };
  }, [open]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const isVisible = open && !isSuppressedRoute;
    if (isVisible) {
      document.documentElement.dataset["newYearPopupOpen"] = "true";
    } else {
      delete document.documentElement.dataset["newYearPopupOpen"];
    }
    window.dispatchEvent(new CustomEvent("lambda-prep:new-year-popup-change", { detail: { open: isVisible } }));
    return () => {
      if (isVisible) {
        delete document.documentElement.dataset["newYearPopupOpen"];
        window.dispatchEvent(new CustomEvent("lambda-prep:new-year-popup-change", { detail: { open: false } }));
      }
    };
  }, [open, isSuppressedRoute]);

  const dismiss = () => {
    setOpen(false);
    setIsAngryOutside(false);
    setAngryShake(false);
    setAngryClickMsg(undefined);
    const preview = (() => {
      try {
        return new URLSearchParams(searchStr || window.location.search).get("previewNewYear") === "1";
      } catch {
        return false;
      }
    })();
    if (!preview) {
      const stamp = String(Date.now());
      try {
        window.localStorage.setItem(NEW_YEAR_2027_POPUP_STORAGE_KEY, stamp);
      } catch {
        // ignore storage restrictions
      }
      try {
        document.cookie = `${NEW_YEAR_2027_POPUP_COOKIE_NAME}=${encodeURIComponent(stamp)}; path=/; max-age=31536000; SameSite=Lax`;
      } catch {
        // ignore cookie restrictions
      }
    }
  };

  if (!open) return null;

  return (
    <ModalRoot open={open} onOpenChange={(next) => { if (!next) dismiss(); }}>
      <ModalSurface
        overlayClassName="modal-backdrop"
        className="ny27-modal-surface"
        onPointerDownOutside={(event) => {
          event.preventDefault();
          triggerOutsideClickAnger();
        }}
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
      >
        <div ref={cardWrapRef}>
          <NewYear2027Card
            onClose={dismiss}
            angry={isAngryOutside}
            angryShake={angryShake}
            angryMessage={angryClickMsg}
          />
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}
