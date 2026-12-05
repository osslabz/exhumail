import { ExhumailError } from '../../src/core/errors.ts';

export interface Markers {
  start: string;
  end: string;
}

export class MissingMarkerError extends ExhumailError {}

export function replaceBetweenMarkers(
  doc: string,
  content: string,
  markers: Markers,
): string {
  const start = doc.indexOf(markers.start);
  const end = doc.indexOf(markers.end);
  if (start === -1 || end === -1 || end < start) {
    throw new MissingMarkerError(
      `Expected ${markers.start} followed by ${markers.end}`,
    );
  }
  return `${doc.slice(0, start + markers.start.length)}\n${content}\n${doc.slice(end)}`;
}
