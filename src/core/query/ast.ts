export type TextField = 'any' | 'subject';
export type SubstringField = 'from' | 'to' | 'cc' | 'folder';
export type FlagName = 'attachment' | 'unread' | 'flagged' | 'deleted';

export type Atom =
  | { kind: 'text'; field: TextField; value: string; prefix: boolean }
  | { kind: 'substring'; field: SubstringField; value: string }
  | { kind: 'flag'; flag: FlagName }
  | {
      kind: 'date';
      bound: 'before' | 'after';
      year: number;
      month?: number;
      day?: number;
    };

export interface Term {
  negated: boolean;
  atom: Atom;
}

/** AND over clauses, OR within a clause; every clause is non-empty. */
export interface QueryAst {
  clauses: Term[][];
}

export type QueryWarningKind =
  | 'unterminated-quote'
  | 'empty-term'
  | 'empty-value'
  | 'dangling-or'
  | 'invalid-date'
  | 'invalid-value'
  | 'unsearchable-term'
  | 'unmatched-parenthesis'
  | 'balanced-parentheses'
  | 'unknown-folder';

export interface QueryWarning {
  kind: QueryWarningKind;
  /** The raw input piece the warning is about. */
  token: string;
}

export interface ParsedQuery {
  ast: QueryAst;
  warnings: QueryWarning[];
}

export const OPERATOR_FIELDS = [
  'from',
  'to',
  'cc',
  'subject',
  'folder',
  'has',
  'is',
  'before',
  'after',
] as const;

export type OperatorField = (typeof OPERATOR_FIELDS)[number];

/** Other names users type for an operator. */
export const OPERATOR_ALIASES: Readonly<Record<string, OperatorField>> = {
  in: 'folder',
};

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
