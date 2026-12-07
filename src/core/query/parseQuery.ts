import {
  OPERATOR_ALIASES,
  OPERATOR_FIELDS,
  daysInMonth,
  type Atom,
  type FlagName,
  type OperatorField,
  type ParsedQuery,
  type QueryWarning,
  type QueryWarningKind,
  type SubstringField,
  type Term,
} from './ast';
import { capture } from '../indexedAccess';

const WHITESPACE = /\s/;
const FIELD_PREFIX = /([a-z]+):/iy;
const DATE_VALUE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

const SUBSTRING_FIELDS: readonly string[] = ['from', 'to', 'cc', 'folder'];
const FLAGS_BY_OPERATOR: Readonly<Record<'has' | 'is', readonly FlagName[]>> = {
  has: ['attachment'],
  is: ['unread', 'flagged', 'deleted'],
};

interface Field {
  name: OperatorField;
  /** The field name as typed, for degrading the term back to text. */
  written: string;
}

interface BuiltAtom {
  atom: Atom;
  warning?: QueryWarningKind;
}

function isOperatorField(name: string): name is OperatorField {
  return (OPERATOR_FIELDS as readonly string[]).includes(name);
}

function operatorFieldOf(name: string): OperatorField | null {
  if (Object.hasOwn(OPERATOR_ALIASES, name))
    return OPERATOR_ALIASES[name] ?? null;
  return isOperatorField(name) ? name : null;
}

function dateAtom(bound: 'before' | 'after', value: string): Atom | null {
  const match = DATE_VALUE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] === undefined ? undefined : Number(match[2]);
  const day = match[3] === undefined ? undefined : Number(match[3]);
  if (year < 1000) return null;
  if (month !== undefined && (month < 1 || month > 12)) return null;
  if (
    month !== undefined &&
    day !== undefined &&
    (day < 1 || day > daysInMonth(year, month))
  ) {
    return null;
  }
  const atom: Atom = { kind: 'date', bound, year };
  if (month !== undefined) atom.month = month;
  if (day !== undefined) atom.day = day;
  return atom;
}

function flagAtom(operator: 'has' | 'is', value: string): Atom | null {
  const lower = value.toLowerCase();
  const flag = FLAGS_BY_OPERATOR[operator].find(
    (candidate) => candidate === lower,
  );
  return flag ? { kind: 'flag', flag } : null;
}

function buildAtom(
  field: Field | null,
  value: string,
  prefix: boolean,
): BuiltAtom {
  if (!field) return { atom: { kind: 'text', field: 'any', value, prefix } };
  const { name } = field;
  if (name === 'subject')
    return { atom: { kind: 'text', field: 'subject', value, prefix } };
  if (SUBSTRING_FIELDS.includes(name)) {
    return {
      atom: { kind: 'substring', field: name as SubstringField, value },
    };
  }
  const flagOperator = name === 'has' || name === 'is' ? name : undefined;
  const atom = flagOperator
    ? flagAtom(flagOperator, value)
    : dateAtom(name as 'before' | 'after', value);
  if (atom) return { atom };
  return {
    atom: {
      kind: 'text',
      field: 'any',
      value: `${field.written}:${value}`,
      prefix: false,
    },
    warning: flagOperator ? 'invalid-value' : 'invalid-date',
  };
}

/** One linear pass. Never throws: malformed pieces degrade to free text or are dropped with a warning. */
export function parseQuery(text: string): ParsedQuery {
  const clauses: Term[][] = [];
  const warnings: QueryWarning[] = [];
  let current: Term[] = [];
  let lastWasTerm = false;
  let orPending = false;
  let pos = 0;
  let openParentheses = 0;
  let unmatchedClose = false;
  let balancedPair = false;

  const warn = (kind: QueryWarningKind, start: number) => {
    warnings.push({ kind, token: text.slice(start, pos) });
  };

  const addTerm = (term: Term) => {
    if (!orPending) {
      current = [];
      clauses.push(current);
    }
    current.push(term);
    orPending = false;
    lastWasTerm = true;
  };

  const isOrKeyword = () =>
    text[pos] === 'O' &&
    text[pos + 1] === 'R' &&
    (pos + 2 === text.length || WHITESPACE.test(text.charAt(pos + 2)));

  const readField = (): Field | null => {
    FIELD_PREFIX.lastIndex = pos;
    const match = FIELD_PREFIX.exec(text);
    if (!match) return null;
    const written = capture(match, 1);
    const name = operatorFieldOf(written.toLowerCase());
    if (name === null) return null;
    pos += match[0].length;
    return { name, written };
  };

  const readQuoted = () => {
    const close = text.indexOf('"', pos + 1);
    const terminated = close !== -1;
    const value = text.slice(pos + 1, terminated ? close : text.length);
    pos = terminated ? close + 1 : text.length;
    let prefix = false;
    while (terminated && text[pos] === '*') {
      prefix = true;
      pos++;
    }
    return { value, prefix, terminated };
  };

  // Parentheses do not group terms; counting them warns a user who expects they do.
  const countParenthesis = (char: string) => {
    if (char === '(') {
      openParentheses++;
    } else if (char === ')') {
      if (openParentheses > 0) {
        openParentheses--;
        balancedPair = true;
      } else {
        unmatchedClose = true;
      }
    }
  };

  const readBare = () => {
    const start = pos;
    while (
      pos < text.length &&
      text[pos] !== '"' &&
      !WHITESPACE.test(text.charAt(pos))
    ) {
      countParenthesis(text.charAt(pos));
      pos++;
    }
    let end = pos;
    while (end > start && text[end - 1] === '*') end--;
    return {
      value: text.slice(start, end),
      prefix: end < pos,
      terminated: true,
    };
  };

  while (pos < text.length) {
    if (WHITESPACE.test(text.charAt(pos))) {
      pos++;
      continue;
    }
    const start = pos;

    if (isOrKeyword()) {
      pos += 2;
      if (lastWasTerm) {
        orPending = true;
        lastWasTerm = false;
      } else {
        warn('dangling-or', start);
      }
      continue;
    }

    const negated = text[pos] === '-';
    if (negated) pos++;
    const field = readField();
    const { value, prefix, terminated } =
      text[pos] === '"' ? readQuoted() : readBare();

    if (!terminated) warn('unterminated-quote', start);
    else if (value === '') warn(field ? 'empty-value' : 'empty-term', start);
    if (value === '') continue;

    const { atom, warning } = buildAtom(field, value, prefix);
    if (warning) warn(warning, start);
    addTerm({ negated, atom });
  }

  if (orPending) warnings.push({ kind: 'dangling-or', token: 'OR' });
  if (unmatchedClose) {
    warnings.push({ kind: 'unmatched-parenthesis', token: ')' });
  }
  if (openParentheses > 0) {
    warnings.push({ kind: 'unmatched-parenthesis', token: '(' });
  }
  if (balancedPair) {
    warnings.push({ kind: 'balanced-parentheses', token: '()' });
  }

  return { ast: { clauses }, warnings };
}
