import { describe, expect, it } from 'vitest';
import {
  MissingMarkerError,
  replaceBetweenMarkers,
} from '../../../../scripts/markdown/replaceBetweenMarkers';

describe('replaceBetweenMarkers', () => {
  const start = '<!-- probe-results:start -->';
  const end = '<!-- probe-results:end -->';
  const probeMarkers = { start, end };

  it('keeps text outside the markers byte-identical', () => {
    const before = 'head\r\n  text\n';
    const after = '\ntail  \n\n';
    const result = replaceBetweenMarkers(
      `${before}${start}\nold\n${end}${after}`,
      'new',
      probeMarkers,
    );
    expect(result).toBe(`${before}${start}\nnew\n${end}${after}`);
  });

  it('replaces the block between the given markers', () => {
    const markers = { start: '<!-- a:start -->', end: '<!-- a:end -->' };
    const result = replaceBetweenMarkers(
      `${start}\nkeep\n${end}\n${markers.start}\nold\n${markers.end}\n`,
      'new',
      markers,
    );
    expect(result).toBe(
      `${start}\nkeep\n${end}\n${markers.start}\nnew\n${markers.end}\n`,
    );
  });

  it.each([
    ['start', `text\n${end}\n`],
    ['end', `${start}\ntext\n`],
  ])('throws MissingMarkerError when the %s marker is absent', (_, doc) => {
    expect(() => replaceBetweenMarkers(doc, 'x', probeMarkers)).toThrow(
      MissingMarkerError,
    );
  });

  it('throws MissingMarkerError when the end marker comes first', () => {
    const replace = () =>
      replaceBetweenMarkers(`${end}\nold\n${start}\n`, 'x', probeMarkers);
    expect(replace).toThrow(MissingMarkerError);
    expect(replace).toThrow(`Expected ${start} followed by ${end}`);
  });

  it('inserts content that contains the marker text as it is', () => {
    const content = `${start}\n${end}`;
    const result = replaceBetweenMarkers(
      `${start}\nold\n${end}\n`,
      content,
      probeMarkers,
    );
    expect(result).toBe(`${start}\n${content}\n${end}\n`);
  });

  it('keeps a file without a trailing newline without one', () => {
    const result = replaceBetweenMarkers(
      `${start}\nold\n${end}`,
      'new',
      probeMarkers,
    );
    expect(result).toBe(`${start}\nnew\n${end}`);
  });
});
