import { OPERATOR_FIELDS, type Atom, type QueryAst, type Term } from './ast';

const WHITESPACE_OR_QUOTE = /[\s"]/;
const STARTS_WITH_FIELD = new RegExp(`^(?:${OPERATOR_FIELDS.join('|')}):`, 'i');

function quoted(value: string): string {
  return `"${value}"`;
}

function printFieldValue(value: string): string {
  return WHITESPACE_OR_QUOTE.test(value) || value.endsWith('*')
    ? quoted(value)
    : value;
}

function printFreeTextValue(value: string): string {
  const needsQuotes =
    WHITESPACE_OR_QUOTE.test(value) ||
    value.startsWith('-') ||
    value.endsWith('*') ||
    value === 'OR' ||
    STARTS_WITH_FIELD.test(value);
  return needsQuotes ? quoted(value) : value;
}

export function zeroPadded(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function printAtom(atom: Atom): string {
  switch (atom.kind) {
    case 'text': {
      const star = atom.prefix ? '*' : '';
      if (atom.field === 'any') return printFreeTextValue(atom.value) + star;
      return `${atom.field}:${printFieldValue(atom.value)}${star}`;
    }
    case 'substring':
      return `${atom.field}:${printFieldValue(atom.value)}`;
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
  return (term.negated ? '-' : '') + printAtom(term.atom);
}

export function printQuery(ast: QueryAst): string {
  return ast.clauses
    .map((clause) => clause.map(printTerm).join(' OR '))
    .join(' ');
}
