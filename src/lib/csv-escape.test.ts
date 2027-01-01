import { describe, expect, it } from 'vitest';
import { escapeCsvCell, neutralizeCsvFormula } from './csv-escape';

describe('csv-escape formula neutralization', () => {
  it('neutralizes dangerous spreadsheet formula prefixes with a leading apostrophe', () => {
    expect(neutralizeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula('+cmd|"/C calc"!A0')).toBe("'+cmd|\"/C calc\"!A0");
    expect(neutralizeCsvFormula('-1+1+cmd|"/C calc"!A0')).toBe("'-1+1+cmd|\"/C calc\"!A0");
    expect(neutralizeCsvFormula('@SUM(1+1)')).toBe("'@SUM(1+1)");
    expect(neutralizeCsvFormula('\t=1+1')).toBe("'\t=1+1");
    expect(neutralizeCsvFormula('  =HYPERLINK("https://evil.example")')).toBe(
      '\'  =HYPERLINK("https://evil.example")',
    );
  });

  it('preserves plain negative analytics numbers and percentages while quoting delimiters', () => {
    expect(escapeCsvCell('-42')).toBe('-42');
    expect(escapeCsvCell('-12.5%')).toBe('-12.5%');
    expect(escapeCsvCell('-1,200')).toBe('"-1,200"');
    expect(escapeCsvCell('=1+1, "hi"')).toBe('"\'=1+1, ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('line1 line2');
    expect(escapeCsvCell('line1\nline2', { preserveNewlines: true })).toBe('"line1\nline2"');
  });
});
