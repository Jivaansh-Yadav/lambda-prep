import { useEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import { ColorWheelPicker } from "@/components/lambda-prep/color-wheel-picker";
import {
  INK_COLORS,
  INK_FONTS,
  normalizeHexColor,
  type InkFontId,
} from "@/lib/pdf-viewer";

interface InkColorPickerProps {
  color: string;
  onChange: (hex: string) => void;
}

/** Exactly 3 quick preset ink swatches + 4th button launching the inbuilt custom color wheel. */
const QUICK_SWATCHES = INK_COLORS.slice(0, 3);

/**
 * Compact ink color picker: 3 color swatches + 1 custom color wheel trigger
 * opening our site's inbuilt canvas HSV color wheel (no native system dialog).
 */
export function InkColorPicker({ color, onChange }: InkColorPickerProps) {
  const [open, setOpen] = useState(false);
  const normalized = normalizeHexColor(color);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const isCustomColor = !QUICK_SWATCHES.some(
    (s) => s.value.toLowerCase() === normalized.toLowerCase(),
  );

  return (
    <div ref={wrapRef} className="pdf-ink-color-picker-wrap">
      <div className="pdf-ink-group" role="group" aria-label="Ink color">
        {QUICK_SWATCHES.map((swatch) => {
          const selected = normalized.toLowerCase() === swatch.value.toLowerCase();
          return (
            <button
              key={swatch.id}
              type="button"
              className={`pdf-ink-swatch${selected ? " is-selected" : ""}`}
              style={{ backgroundColor: swatch.value }}
              onClick={() => onChange(swatch.value)}
              aria-label={swatch.label}
              aria-pressed={selected}
              title={swatch.label}
            />
          );
        })}
        <button
          type="button"
          className={`pdf-ink-swatch-custom pdf-ink-swatch-wheel${isCustomColor || open ? " is-selected" : ""}`}
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Open color wheel"
          title={`Custom color wheel (${normalized.toUpperCase()})`}
          data-testid="pdf-ink-rgb-trigger"
        >
          <span
            className="pdf-ink-custom-dot"
            style={{ backgroundColor: normalized }}
            aria-hidden="true"
          />
          <Palette size={13} aria-hidden="true" />
        </button>
      </div>

      {open && (
        <div
          className="pdf-ink-rgb-popover is-wheel"
          role="dialog"
          aria-label="Color wheel picker"
          data-testid="pdf-ink-rgb-popover"
        >
          <ColorWheelPicker color={normalized} onChange={onChange} wheelSize={152} />
        </div>
      )}
    </div>
  );
}

interface InkFontSelectProps {
  value: InkFontId;
  onChange: (font: InkFontId) => void;
}

/** Retained for compatibility — Monday Feelings is now the sole default annotation font. */
export function InkFontSelect(_props: InkFontSelectProps) {
  return (
    <span className="pdf-ink-font-badge" style={{ fontFamily: INK_FONTS[0]!.cssFamily }}>
      Monday Feelings
    </span>
  );
}
