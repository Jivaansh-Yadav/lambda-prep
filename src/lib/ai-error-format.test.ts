import { describe, expect, it } from 'vitest';
import {
  extractHttpStatusCode,
  formatClientAiError,
  formatExactAdminAiError,
  formatFlickyHttpError,
} from './ai-error-format';

describe('ai-error-format', () => {
  it('extracts HTTP 502 from raw nginx HTML response without confusing nginx version numbers', () => {
    const html502 =
      '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx/1.22.1</center></body></html><!-- a padding to disable MSIE and Chrome friendly error page -->';
    expect(extractHttpStatusCode(html502)).toBe(502);
    const formatted = formatClientAiError(new Error(html502));
    expect(formatted).toContain('Fliky opened its mouth and said 502 502 502');
    expect(formatted).not.toContain('<html');
    expect(formatted).not.toContain('nginx');
  });

  it('extracts HTTP codes from status objects and phrases cleanly', () => {
    expect(extractHttpStatusCode({ status: 429 })).toBe(429);
    expect(extractHttpStatusCode('Upstream returned 503 Service Unavailable')).toBe(503);
    expect(extractHttpStatusCode(new Error('HTTP 504 Gateway Time-out'))).toBe(504);
    expect(extractHttpStatusCode('Regular validation message without status')).toBeNull();
  });

  it('formats Fliky panic messages with the specific HTTP status code number', () => {
    expect(formatFlickyHttpError(429)).toContain('429 429 429');
    expect(formatFlickyHttpError(503)).toContain('503 503 503');
    expect(formatFlickyHttpError(500)).toContain('500 500 500');
    expect(formatFlickyHttpError(429)).not.toMatch(/\bHTTP\b/);
  });

  it('converts network/abort/html failures cleanly while preserving custom non-HTML strings', () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    expect(formatClientAiError(abortErr)).toContain('504 504 504');
    expect(formatClientAiError(new TypeError('Failed to fetch'))).toContain('502 502 502');
    expect(formatClientAiError('<html><body>Oops</body></html>')).toContain('502 502 502');
    expect(formatClientAiError('Type a question or attach a study file first.')).toBe(
      'Type a question or attach a study file first.',
    );
  });

  it('preserves exact technical errors for Admin AI without Fliky panic wrapping', () => {
    const html502 =
      '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx/1.22.1</center></body></html>';
    const adminHtmlErr = formatExactAdminAiError(new Error(html502));
    expect(adminHtmlErr).toContain('HTTP 502: 502 Bad Gateway');
    expect(adminHtmlErr).not.toContain('Panik');
    expect(adminHtmlErr).not.toContain('Fliky');
    expect(adminHtmlErr).not.toContain('Flicky');

    const diagnostic =
      'Empty model output from nvidia/nemotron-3.5-lightning-30b-a3b (finish_reason=length, choices=1, prompt_tokens=9100, completion_tokens=2048/2048, reasoning_chars=7420).';
    expect(formatExactAdminAiError(diagnostic)).toBe(diagnostic);
    expect(formatExactAdminAiError(new TypeError('Failed to fetch'))).toBe('Failed to fetch');
  });
});
