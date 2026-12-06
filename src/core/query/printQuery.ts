import {
  OPERATOR_ALIASES,
  OPERATOR_FIELDS,
  type Atom,
  type QueryAst,
  type Term,
} from './ast';

const WHITESPACE_OR_QUOTE = /[\s"]/;
const STARTS_WITH_FIELD = new RegExp(
  `^(?:${[...OPERATOR_FIELDS, ...Object.keys(OPERATOR_ALIASES)].join('|')}):`,
  'i',
);

function printValue(value: string, quote: boolean): string {
  return quote ? `"${value}"` : value;
}

function fieldValueNeedsQuotes(value: string): boolean {
  return WHITESPACE_OR_QUOTE.test(value) || value.endsWith('*');
}

function freeTextNeedsQuotes(value: string): boolean {
  return (
    WHITESPACE_OR_QUOTE.test(value) ||
    value.startsWith('-') ||
    value.endsWith('*') ||
    value === 'OR' ||
    STARTS_WITH_FIELD.test(value)
  );
}

/** The value as printed without quotes; undefined for a value that needs them or an atom without one. */
function bareValue(atom: Atom): string | undefined {
  if (atom.kind === 'text') {
    const needsQuotes =
      atom.field === 'any' ? freeTextNeedsQuotes : fieldValueNeedsQuotes;
    return needsQuotes(atom.value) ? undefined : atom.value;
  }
  if (atom.kind === 'substring') {
    return fieldValueNeedsQuotes(atom.value) ? undefined : atom.value;
  }
  return undefined;
}

/** The terms whose bare parentheses the parser would find unmatched, counting the way it does. */
function termsWithUnmatchedParentheses(
  terms: readonly Term[],
  quoted: ReadonlySet<number>,
): Set<number> {
  const openedBy: number[] = [];
  const unmatched = new Set<number>();
  terms.forEach((term, index) => {
    const value = quoted.has(index) ? undefined : bareValue(term.atom);
    for (const char of value ?? '') {
      if (char === '(') openedBy.push(index);
      else if (char === ')' && openedBy.pop() === undefined) {
        unmatched.add(index);
      }
    }
  });
  openedBy.forEach((index) => unmatched.add(index));
  return unmatched;
}

/** The terms to quote so the printed query never warns of an unmatched parenthesis; balanced ones print bare. */
function termsToQuote(terms: readonly Term[]): Set<number> {
  const quoted = new Set<number>();
  // Quoting a term hides its parentheses, which can leave a partner in another term unmatched.
  for (;;) {
    const unmatched = termsWithUnmatchedParentheses(terms, quoted);
    if (unmatched.size === 0) return quoted;
    unmatched.forEach((index) => quoted.add(index));
  }
}

export function zeroPadded(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function printAtom(atom: Atom, quoteValue: boolean): string {
  const printed = (value: string) =>
    printValue(value, quoteValue || bareValue(atom) === undefined);
  switch (atom.kind) {
    case 'text': {
      const star = atom.prefix ? '*' : '';
      if (atom.field === 'any') return printed(atom.value) + star;
      return `${atom.field}:${printed(atom.value)}${star}`;
    }
    case 'substring':
      return `${atom.field}:${printed(atom.value)}`;
    case 'flag':
      return atom.flag === 'attachment' ? 'has:attachment' : `is:${atom.flag}`;
    case 'date': {
      let date = zeroPadded(atom.year, 4);
      if (atom.month !== undefined) date += `-${zeroPadded(atom.month, 2)}`;
      if (atom.day !== undefined) date += `-${zeroPadded(atom.day, 2)}`;
      return `${atom.bound}:${date}`;
    }
  }
}

export function printTerm(term: Term): string {
  return printQuery({ clauses: [[term]] });
}

export function printQuery(ast: QueryAst): string {
  const toQuote = termsToQuote(ast.clauses.flat());
  let index = 0;
  const printNext = (term: Term) =>
    (term.negated ? '-' : '') + printAtom(term.atom, toQuote.has(index++));
  return ast.clauses
    .map((clause) => clause.map(printNext).join(' OR '))
    .join(' ');
}
