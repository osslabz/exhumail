import {
  daysInMonth,
  type Atom,
  type FlagName,
  type QueryAst,
  type Term,
} from '../../core/query/ast';
import { parseQuery } from '../../core/query/parseQuery';
import { printQuery } from '../../core/query/printQuery';

export interface QueryForm {
  from: string;
  to: string;
  subject: string;
  words: string;
  exclude: string;
  /** `YYYY-MM-DD` or empty. */
  dateFrom: string;
  dateTo: string;
  attachment: boolean;
  unread: boolean;
  flagged: boolean;
  deleted: boolean;
}

export const EMPTY_QUERY_FORM: QueryForm = {
  from: '',
  to: '',
  subject: '',
  words: '',
  exclude: '',
  dateFrom: '',
  dateTo: '',
  attachment: false,
  unread: false,
  flagged: false,
  deleted: false,
};

/** SQLite refuses 500 terms or more, and core reports it as too complex. */
export const MAX_FORM_TERMS = 499;

const FLAGS: readonly FlagName[] = [
  'attachment',
  'unread',
  'flagged',
  'deleted',
];

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 1000;
const MAX_YEAR = 9999;

interface Day {
  year: number;
  month: number;
  day: number;
}

function parseDay(text: string): Day | null {
  const match = ISO_DAY.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const real =
    year >= MIN_YEAR &&
    year <= MAX_YEAR &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month);
  return real ? { year, month, day } : null;
}

function shiftDay({ year, month, day }: Day, days: number): Day | null {
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const result = {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
  return result.year >= MIN_YEAR && result.year <= MAX_YEAR ? result : null;
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

const formatDay = ({ year, month, day }: Day) =>
  `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;

const dateTerm = (bound: 'after' | 'before', day: Day): Term[] => [
  { negated: false, atom: { kind: 'date', bound, ...day } },
];

const fieldValue = (text: string) => text.replaceAll('"', '').trim();

function fieldClause(atom: Atom | null): Term[][] {
  return atom ? [[{ negated: false, atom }]] : [];
}

function leadingFieldClauses(form: QueryForm): Term[][] {
  const from = fieldValue(form.from);
  const to = fieldValue(form.to);
  const subject = fieldValue(form.subject);
  return [
    ...fieldClause(
      from ? { kind: 'substring', field: 'from', value: from } : null,
    ),
    ...fieldClause(to ? { kind: 'substring', field: 'to', value: to } : null),
    ...fieldClause(
      subject
        ? { kind: 'text', field: 'subject', value: subject, prefix: false }
        : null,
    ),
  ];
}

function excludeClauses(exclude: string): Term[][] {
  return parseQuery(exclude).ast.clauses.flatMap((clause) =>
    clause.map((term): Term[] => [{ ...term, negated: true }]),
  );
}

function dateClauses(form: QueryForm): Term[][] {
  const clauses: Term[][] = [];
  const first = parseDay(form.dateFrom);
  const last = parseDay(form.dateTo);
  const before = last && shiftDay(last, 1);
  if (first) clauses.push(dateTerm('after', first));
  if (before) clauses.push(dateTerm('before', before));
  return clauses;
}

export function formToAst(form: QueryForm): QueryAst {
  return {
    clauses: [
      ...leadingFieldClauses(form),
      ...parseQuery(form.words).ast.clauses,
      ...excludeClauses(form.exclude),
      ...dateClauses(form),
      ...FLAGS.filter((flag) => form[flag]).map((flag): Term[] => [
        { negated: false, atom: { kind: 'flag', flag } },
      ]),
    ],
  };
}

export const formToQuery = (form: QueryForm): string =>
  printQuery(formToAst(form));

export function withinTermLimit(ast: QueryAst): boolean {
  const terms = ast.clauses.reduce((sum, clause) => sum + clause.length, 0);
  return terms <= MAX_FORM_TERMS;
}

const printTerm = (term: Term) => printQuery({ clauses: [[term]] });

const isPlainValue = (value: string) =>
  value === value.trim() && !value.includes('"');

/** The day a coarse date starts on. */
function firstDayOf(atom: Extract<Atom, { kind: 'date' }>): Day {
  return { year: atom.year, month: atom.month ?? 1, day: atom.day ?? 1 };
}

/** Puts the term into its field when the field is free and the term fits. Returns whether it did. */
function fillField(form: QueryForm, term: Term): boolean {
  if (term.negated) return false;
  const { atom } = term;
  // From, To and Subject print before Has the words, so the first fitting clause is the one a re-read finds again.
  switch (atom.kind) {
    case 'substring':
      if (
        (atom.field === 'from' || atom.field === 'to') &&
        form[atom.field] === '' &&
        isPlainValue(atom.value)
      ) {
        form[atom.field] = atom.value;
        return true;
      }
      return false;
    case 'text':
      if (
        atom.field === 'subject' &&
        !atom.prefix &&
        form.subject === '' &&
        isPlainValue(atom.value)
      ) {
        form.subject = atom.value;
        return true;
      }
      return false;
    case 'flag':
    case 'date':
      return false;
  }
}

/** Dates and flags print after Has the words, so the last fitting clause is the one a re-read finds again. */
function fillTrailingField(form: QueryForm, term: Term): boolean {
  if (term.negated) return false;
  const { atom } = term;
  if (atom.kind === 'flag' && !form[atom.flag]) {
    form[atom.flag] = true;
    return true;
  }
  if (atom.kind !== 'date') return false;
  const start = firstDayOf(atom);
  if (atom.bound === 'after' && form.dateFrom === '') {
    form.dateFrom = formatDay(start);
    return true;
  }
  const dayBefore = atom.bound === 'before' && shiftDay(start, -1);
  if (dayBefore && form.dateTo === '') {
    form.dateTo = formatDay(dayBefore);
    return true;
  }
  return false;
}

const singleTerm = (clause: Term[]): Term | undefined =>
  clause.length === 1 ? clause[0] : undefined;

export function astToForm(ast: QueryAst): QueryForm {
  const form: QueryForm = { ...EMPTY_QUERY_FORM };
  const claimed = new Set<Term[]>();

  for (const clause of ast.clauses) {
    const term = singleTerm(clause);
    if (term && fillField(form, term)) claimed.add(clause);
  }
  for (const clause of [...ast.clauses].reverse()) {
    const term = singleTerm(clause);
    if (term && fillTrailingField(form, term)) claimed.add(clause);
  }

  const words: Term[][] = [];
  const excluded: string[] = [];
  for (const clause of ast.clauses) {
    if (claimed.has(clause)) continue;
    const term = singleTerm(clause);
    if (
      term?.negated &&
      term.atom.kind === 'text' &&
      term.atom.field === 'any'
    ) {
      excluded.push(printTerm({ ...term, negated: false }));
    } else {
      words.push(clause);
    }
  }

  form.words = printQuery({ clauses: words });
  form.exclude = excluded.join(' ');
  return form;
}

export const formFromQuery = (text: string): QueryForm =>
  astToForm(parseQuery(text).ast);
