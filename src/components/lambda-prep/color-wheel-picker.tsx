import { useEffect, useRef, useState } from 'react';
import { hexToRgb, normalizeHexColor, rgbToHex } from '@/lib/pdf-viewer';

interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const c = v * s;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp >= 0 && hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = v - c;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

interface ColorWheelPickerProps {
  color: string;
  onChange: (hex: string) => void;
  wheelSize?: number;
}

/**
 * Reusable inbuilt custom HSV color wheel (pure canvas — no system `<input type="color">` popup).
 * Shared by both the PDF/Image annotation toolbar and the floating scratchpad.
 */
export function ColorWheelPicker({ color, onChange, wheelSize = 148 }: ColorWheelPickerProps) {
  const normalized = normalizeHexColor(color);
  const initialRgb = hexToRgb(normalized) ?? { r: 37, g: 99, b: 235 };
  const [hsv, setHsv] = useState<HsvColor>(() => rgbToHsv(initialRgb.r, initialRgb.g, initialRgb.b));
  const [hexDraft, setHexDraft] = useState(normalized);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const lastEmittedRef = useRef(normalized);

  // Sync external color updates without overwriting live wheel dragging.
  useEffect(() => {
    setHexDraft(normalized);
    if (normalized.toLowerCase() === lastEmittedRef.current.toLowerCase()) return;
    const rgb = hexToRgb(normalized);
    if (!rgb) return;
    setHsv(rgbToHsv(rgb.r, rgb.g, rgb.b));
  }, [normalized]);

  // Paint the circular HSV wheel at current value (brightness).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const radius = wheelSize / 2;
    const img = ctx.createImageData(wheelSize, wheelSize);
    const data = img.data;

    for (let y = 0; y < wheelSize; y += 1) {
      for (let x = 0; x < wheelSize; x += 1) {
        const dx = x - radius + 0.5;
        const dy = y - radius + 0.5;
        const dist = Math.hypot(dx, dy);
        const idx = (y * wheelSize + x) * 4;
        if (dist > radius) {
          data[idx + 3] = 0;
          continue;
        }
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const h = (angle + 360) % 360;
        const s = Math.min(1, dist / radius);
        const { r, g, b } = hsvToRgb(h, s, hsv.v);
        const edgeAlpha = dist > radius - 1.2 ? Math.max(0, (radius - dist) / 1.2) : 1;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = Math.round(edgeAlpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [wheelSize, hsv.v]);

  const emitHsv = (next: HsvColor) => {
    setHsv(next);
    const { r, g, b } = hsvToRgb(next.h, next.s, next.v);
    const hex = rgbToHex(r, g, b);
    lastEmittedRef.current = hex;
    setHexDraft(hex);
    onChange(hex);
  };

  const pickAtPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const radius = rect.width / 2;
    const dx = clientX - rect.left - radius;
    const dy = clientY - rect.top - radius;
    const dist = Math.min(radius, Math.hypot(dx, dy));
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const h = (angle + 360) % 360;
    const s = radius > 0 ? Math.min(1, dist / radius) : 0;
    emitHsv({ h, s, v: hsv.v });
  };

  const handleHexInput = (raw: string) => {
    setHexDraft(raw);
    const withHash = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([a-f0-9]{3}|[a-f0-9]{6})$/i.test(withHash.trim())) {
      const nextHex = normalizeHexColor(withHash, normalized);
      lastEmittedRef.current = nextHex;
      const rgb = hexToRgb(nextHex);
      if (rgb) setHsv(rgbToHsv(rgb.r, rgb.g, rgb.b));
      onChange(nextHex);
    }
  };

  const rad = (hsv.h * Math.PI) / 180;
  const thumbRadius = (hsv.s * wheelSize) / 2;
  const thumbX = wheelSize / 2 + Math.cos(rad) * thumbRadius;
  const thumbY = wheelSize / 2 + Math.sin(rad) * thumbRadius;

  return (
    <div className="lp-color-wheel-picker" data-testid="lp-color-wheel-picker">
      <div
        className="lp-color-wheel-stage"
        style={{ width: wheelSize, height: wheelSize }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          pickAtPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          pickAtPointer(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        role="slider"
        aria-label="Color wheel hue and saturation"
        aria-valuetext={normalized.toUpperCase()}
        tabIndex={0}
      >
        <canvas
          ref={canvasRef}
          width={wheelSize}
          height={wheelSize}
          className="lp-color-wheel-canvas"
        />
        <span
          className="lp-color-wheel-thumb"
          style={{
            left: `${thumbX}px`,
            top: `${thumbY}px`,
            backgroundColor: normalized,
          }}
          aria-hidden="true"
        />
      </div>

      <label className="lp-color-wheel-slider-row">
        <span>Shade</span>
        <input
          type="range"
          min={15}
          max={100}
          value={Math.round(hsv.v * 100)}
          onChange={(e) => emitHsv({ ...hsv, v: Number(e.target.value) / 100 })}
          aria-label="Color brightness"
          className="lp-color-wheel-range"
          style={{
            background: `linear-gradient(90deg, #111827 0%, ${(() => {
              const pure = hsvToRgb(hsv.h, hsv.s, 1);
              return rgbToHex(pure.r, pure.g, pure.b);
            })()} 100%)`,
          }}
        />
      </label>

      <div className="lp-color-wheel-hex-row">
        <span
          className="lp-color-wheel-preview"
          style={{ backgroundColor: normalized }}
          aria-hidden="true"
        />
        <input
          type="text"
          value={hexDraft}
          onChange={(e) => handleHexInput(e.target.value)}
          onBlur={() => setHexDraft(normalized)}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-label="Hex color value"
          className="lp-color-wheel-hex-input"
        />
      </div>
    </div>
  );
}
