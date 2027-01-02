import { Minus, Plus } from 'lucide-react';
import { useId } from 'react';

interface DigitStepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  ariaLabel: string;
  onChange: (next: number) => void;
}

/**
 * Compact Lambda Prep numeric stepper with custom +/- buttons.
 * Replaces buggy full-width native number inputs & browser spinners.
 */
export function DigitStepper({
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'm',
  ariaLabel,
  onChange,
}: DigitStepperProps) {
  const inputId = useId();
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)));

  const handleDecrement = () => onChange(clamp(value - step));
  const handleIncrement = () => onChange(clamp(value + step));

  const handleTextChange = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) return;
    onChange(clamp(Number(digits)));
  };

  return (
    <div className="lp-digit-stepper" role="group" aria-label={ariaLabel}>
      <label htmlFor={inputId} className="lp-digit-stepper-label">
        {label}
      </label>
      <div className="lp-digit-stepper-control">
        <button
          type="button"
          className="lp-digit-stepper-btn"
          onClick={handleDecrement}
          disabled={value <= min}
          aria-label={`Decrease ${ariaLabel}`}
        >
          <Minus size={11} strokeWidth={2.5} aria-hidden="true" />
        </button>
        <div className="lp-digit-stepper-readout">
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={3}
            value={String(value)}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                handleIncrement();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                handleDecrement();
              }
            }}
            aria-label={ariaLabel}
            className="lp-digit-stepper-input"
          />
          {unit && <span className="lp-digit-stepper-unit">{unit}</span>}
        </div>
        <button
          type="button"
          className="lp-digit-stepper-btn"
          onClick={handleIncrement}
          disabled={value >= max}
          aria-label={`Increase ${ariaLabel}`}
        >
          <Plus size={11} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
