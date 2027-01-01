import { setPersistedFlagValue } from '@/hooks/use-persisted-flag';
import { dispatchOpenFlikyChat } from '@/lib/active-pdf-context';
import type { AiFrontendActionData } from '@/lib/ai-genui';
import { loadDoodlesEnabled, saveDoodlesEnabled } from '@/lib/doodle-prefs';

export const FLIKY_ISLAND_CONTROL_EVENT = 'lp:fliky-island-control';

const PDF_INVERTED_STORAGE_KEY = 'lambda-prep:pdf-inverted';

export interface FlikyIslandControlDetail {
  tab?: 'chat' | 'countdown' | 'pomodoro' | 'updates';
  timerCommand?: 'start' | 'pause' | 'reset' | 'toggle';
  presetId?: '25-5' | '50-10' | '15-3';
}

export function dispatchFlikyIslandControl(detail: FlikyIslandControlDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<FlikyIslandControlDetail>(FLIKY_ISLAND_CONTROL_EVENT, { detail }),
  );
}

export function getAiActionLabel(data: AiFrontendActionData): string {
  switch (data.action) {
    case 'toggle_theme':
      return 'Toggle theme';
    case 'set_theme':
      return data.value === 'dark'
        ? 'Switch to dark mode'
        : data.value === 'light'
          ? 'Switch to light mode'
          : 'Use system theme';
    case 'toggle_doodles':
      return data.value === false
        ? 'Turn doodles off (Lone Wanderer)'
        : data.value === true
          ? 'Turn doodles on (Family Man)'
          : 'Toggle doodles';
    case 'open_pdf_picker':
      return 'Find a PDF';
    case 'open_fliky_tab':
      return data.value === 'pomodoro'
        ? 'Open Focus Timer'
        : data.value === 'countdown'
          ? 'Open Exam Countdown'
          : data.value === 'updates'
            ? 'Open Updates'
            : 'Open Fliky Chat';
    case 'control_focus_timer':
      return data.value === 'start'
        ? 'Start Focus timer'
        : data.value === 'pause'
          ? 'Pause Focus timer'
          : data.value === 'reset'
            ? 'Reset Focus timer'
            : 'Toggle Focus timer';
    case 'toggle_pdf_invert':
      return data.value === false
        ? 'Turn off PDF Dark Mode'
        : data.value === true
          ? 'Turn on PDF Dark Mode'
          : 'Toggle PDF Dark Mode';
    case 'navigate':
      return `Open ${data.to ?? 'page'}`;
  }
}

export interface FrontendActionDeps {
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  toggleTheme: () => void;
  navigate: (opts: { href: string }) => Promise<unknown> | void;
  onOpenPdfPicker?: (() => void) | undefined;
}

/**
 * Executes a validated allowlisted frontend UI action across theme, doodles,
 * PDF reader preferences, Fliky Dynamic Island controls, and internal routing.
 */
export function executeFrontendAction(
  data: AiFrontendActionData,
  deps: FrontendActionDeps,
): boolean {
  switch (data.action) {
    case 'toggle_theme':
      deps.toggleTheme();
      return true;

    case 'set_theme':
      if (data.value === 'light' || data.value === 'dark' || data.value === 'system') {
        deps.setTheme(data.value);
        return true;
      }
      return false;

    case 'toggle_doodles': {
      const next =
        typeof data.value === 'boolean' ? data.value : !loadDoodlesEnabled();
      saveDoodlesEnabled(next);
      return true;
    }

    case 'open_pdf_picker':
      if (deps.onOpenPdfPicker) {
        deps.onOpenPdfPicker();
      } else {
        dispatchOpenFlikyChat({ openPdfPicker: true });
      }
      return true;

    case 'open_fliky_tab': {
      const tab =
        data.value === 'chat' ||
        data.value === 'countdown' ||
        data.value === 'pomodoro' ||
        data.value === 'updates'
          ? data.value
          : 'chat';
      dispatchFlikyIslandControl({ tab });
      return true;
    }

    case 'control_focus_timer': {
      const cmd =
        data.value === 'start' ||
        data.value === 'pause' ||
        data.value === 'reset' ||
        data.value === 'toggle'
          ? data.value
          : 'toggle';
      dispatchFlikyIslandControl({
        tab: 'pomodoro',
        timerCommand: cmd,
        presetId: data.presetId,
      });
      return true;
    }

    case 'toggle_pdf_invert': {
      let next: boolean;
      if (typeof data.value === 'boolean') {
        next = data.value;
      } else {
        let cur = false;
        try {
          cur = typeof window !== 'undefined' && window.localStorage.getItem(PDF_INVERTED_STORAGE_KEY) === '1';
        } catch {
          cur = false;
        }
        next = !cur;
      }
      setPersistedFlagValue(PDF_INVERTED_STORAGE_KEY, next);
      return true;
    }

    case 'navigate':
      if (data.to) {
        void deps.navigate({ href: data.to });
        return true;
      }
      return false;
  }
}
