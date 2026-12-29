import { useEffect, useRef, useState } from "react";
import { Palette, Pipette } from "lucide-react";
import {
  INK_COLORS,
  INK_FONTS,
  hexToRgb,
  normalizeHexColor,
  rgbToHex,
  type InkFontId,
} from "@/lib/pdf-viewer";

interface InkColorPickerProps {
  color: string;
  onChange: (hex: string) => void;
}

/**
 * Preset ink swatches paired with an RGB / hex color picker popover
 * (native color input, editable hex code, and synchronized R/G/B 0–255 sliders
 * with numeric fields).
 */
export function InkColorPicker({ color, onChange }: InkColorPickerProps) {
  const [open, setOpen] = useState(false);
  const normalized = normalizeHexColor(color);
  const [hexDraft, setHexDraft] = useState(normalized);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHexDraft(normalized);
  }, [normalized]);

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

  const rgb = hexToRgb(normalized) ?? { r: 37, g: 99, b: 235 };
  const isCustomColor = !INK_COLORS.some(
    (s) => s.value.toLowerCase() === normalized.toLowerCase(),
  );

  const updateChannel = (channel: "r" | "g" | "b", value: number) => {
    const next = { ...rgb, [channel]: value };
    onChange(rgbToHex(next.r, next.g, next.b));
  };

  const handleHexChange = (raw: string) => {
    setHexDraft(raw);
    const withHash = raw.startsWith("#") ? raw : `#${raw}`;
    if (/^#([a-f0-9]{3}|[a-f0-9]{6})$/i.test(withHash.trim())) {
      onChange(normalizeHexColor(withHash, normalized));
    }
  };

  return (
    <div ref={wrapRef} className="pdf-ink-color-picker-wrap">
      <div className="pdf-ink-group" role="group" aria-label="Ink color">
        {INK_COLORS.map((swatch) => {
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
          className={`pdf-ink-swatch-custom${isCustomColor || open ? " is-selected" : ""}`}
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Custom RGB color picker"
          title={`Custom color (${normalized.toUpperCase()})`}
          data-testid="pdf-ink-rgb-trigger"
        >
          <span
            className="pdf-ink-custom-dot"
            style={{ backgroundColor: normalized }}
            aria-hidden="true"
          />
          <Palette size={12} aria-hidden="true" />
        </button>
      </div>

      {open && (
        <div
          className="pdf-ink-rgb-popover"
          role="dialog"
          aria-label="Custom RGB color"
          data-testid="pdf-ink-rgb-popover"
        >
          <div className="pdf-ink-rgb-header">
            <span className="pdf-ink-rgb-title">
              <Pipette size={13} aria-hidden="true" />
              Custom RGB
            </span>
            <span className="pdf-ink-rgb-preview-wrap">
              <span
                className="pdf-ink-rgb-preview"
                style={{ backgroundColor: normalized }}
                aria-hidden="true"
              />
              <input
                type="color"
                className="pdf-ink-rgb-native"
                value={normalized}
                aria-label="Color spectrum picker"
                onChange={(e) => onChange(normalizeHexColor(e.target.value, normalized))}
              />
            </span>
          </div>

          <label className="pdf-ink-rgb-hex-row">
            <span>Hex</span>
            <input
              type="text"
              className="pdf-ink-rgb-hex-input"
              value={hexDraft}
              spellCheck={false}
              autoComplete="off"
              maxLength={7}
              aria-label="Hex color code"
              onChange={(e) => handleHexChange(e.target.value)}
              onBlur={() => setHexDraft(normalized)}
            />
          </label>

          <div className="pdf-ink-rgb-sliders">
            {(
              [
                { key: "r", label: "R", value: rgb.r, track: "#ef4444" },
                { key: "g", label: "G", value: rgb.g, track: "#10b981" },
                { key: "b", label: "B", value: rgb.b, track: "#3b82f6" },
              ] as const
            ).map((ch) => (
              <div key={ch.key} className="pdf-ink-rgb-channel">
                <span className="pdf-ink-rgb-channel-label">{ch.label}</span>
                <input
                  type="range"
                  min={0}
                  max={255}
                  value={ch.value}
                  aria-label={`${ch.label} channel`}
                  className="pdf-ink-rgb-slider"
                  style={{ accentColor: ch.track }}
                  onChange={(e) => updateChannel(ch.key, Number(e.target.value))}
                />
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={ch.value}
                  aria-label={`${ch.label} numeric value`}
                  className="pdf-ink-rgb-num"
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    if (Number.isFinite(parsed)) updateChannel(ch.key, parsed);
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface InkFontSelectProps {
  value: InkFontId;
  onChange: (font: InkFontId) => void;
}

/** Font selector shown in the annotation toolbar when the Text tool is active. */
export function InkFontSelect({ value, onChange }: InkFontSelectProps) {
  return (
    <div className="pdf-ink-font-wrap" role="group" aria-label="Text font">
      <select
        className="pdf-ink-font-select"
        aria-label="Annotation text font"
        data-testid="pdf-ink-font-select"
        value={value}
        onChange={(e) => onChange(e.target.value as InkFontId)}
        style={{
          fontFamily:
            INK_FONTS.find((f) => f.id === value)?.cssFamily ?? INK_FONTS[0]!.cssFamily,
        }}
      >
        {INK_FONTS.map((font) => (
          <option
            key={font.id}
            value={font.id}
            style={{ fontFamily: font.cssFamily, fontWeight: font.weight }}
          >
            {font.label}
          </option>
        ))}
      </select>
    </div>
  );
}
