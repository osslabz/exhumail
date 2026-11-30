export type IndexState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'complete' }
  | { kind: 'cancelled' }
  | { kind: 'locked' }
  | { kind: 'newer-schema' }
  | { kind: 'write-failed'; reason: string }
  | { kind: 'failed'; reason: string };
