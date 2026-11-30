import type { SearchSort } from '../../src/core/query/compileQuery.ts';

export const QUERY_REPEATS = 20;
export const WARMUP_REPEATS = 2;

export interface BenchQuery {
  label: string;
  query: string;
  sort: SearchSort;
}

export const BENCH_QUERIES: readonly BenchQuery[] = [
  { label: 'newest page', query: '', sort: 'newest' },
  { label: 'word', query: 'rechnung', sort: 'relevance' },
  { label: 'compound', query: 'stromrechnung', sort: 'relevance' },
  { label: 'phrase', query: '"quarterly report"', sort: 'relevance' },
  { label: 'prefix', query: 'rech*', sort: 'relevance' },
  { label: 'sender', query: 'from:mueller', sort: 'relevance' },
  {
    label: 'subject and NOT',
    query: 'subject:invoice -urgent',
    sort: 'relevance',
  },
  { label: 'OR', query: 'meeting OR termin', sort: 'relevance' },
  {
    label: 'flag and date',
    query: 'has:attachment after:2015',
    sort: 'relevance',
  },
  {
    label: 'folder and flag',
    query: 'is:unread folder:box-07',
    sort: 'newest',
  },
];

export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) {
    throw new RangeError('percentile needs at least one sample');
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
}

export interface QueryTiming {
  label: string;
  query: string;
  total: number;
  p50Ms: number;
  p95Ms: number;
}

export interface BenchResult {
  variant: 'node' | 'chromium';
  storage: string;
  machine: string;
  messages: number;
  bytes: number;
  indexSeconds: number;
  mbPerSecond: number;
  messagesPerSecond: number;
  queries: QueryTiming[];
}
