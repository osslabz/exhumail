import type { QueryWarning, QueryWarningKind } from '../../core/query/ast';

export const SEARCH_DEBOUNCE_MS = 200;

const LABELS: Record<QueryWarningKind, string> = {
  'unterminated-quote': 'Missing closing quote',
  'empty-term': 'Empty term',
  'empty-value': 'Operator without a value',
  'dangling-or': 'OR without a term',
  'invalid-date': 'Not a date',
  'invalid-value': 'Unknown value',
  'unsearchable-term': 'Needs a letter, a digit or three symbols',
  'unmatched-parenthesis': 'Unmatched parenthesis',
  'balanced-parentheses': 'Parentheses do not group terms',
  'unknown-folder': 'No such folder',
};

export function describeQueryWarning({ kind, token }: QueryWarning): string {
  return `${LABELS[kind]}: ${token}`;
}
