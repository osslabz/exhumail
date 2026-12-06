import { describe, expect, it } from 'vitest';
import { parseQuery } from '../../../../src/core/query/parseQuery.ts';
import {
  EMPTY_QUERY_FORM,
  MAX_FORM_TERMS,
  astToForm,
  formFromQuery,
  formToAst,
  formToQuery,
  withinTermLimit,
  type QueryForm,
} from '../../../../src/ui/search/queryForm.ts';

const FULL_FORM: QueryForm = {
  from: 'ada',
  to: 'bob',
  subject: 'Quarterly report',
  words: 'rechnung*',
  exclude: 'urgent spam',
  dateFrom: '2020-03-01',
  dateTo: '2020-03-10',
  attachment: true,
  unread: true,
  flagged: true,
  deleted: true,
};

const FULL_QUERY =
  'from:ada to:bob subject:"Quarterly report" rechnung* -urgent -spam after:2020-03-01 before:2020-03-11 has:attachment is:unread is:flagged is:deleted';

const form = (changes: Partial<QueryForm>): QueryForm => ({
  ...EMPTY_QUERY_FORM,
  ...changes,
});

describe('queryForm', () => {
  it('prints the fields in a fixed order', () => {
    expect(formToQuery(FULL_FORM)).toBe(FULL_QUERY);
  });

  it('reads every field back', () => {
    expect(formFromQuery(FULL_QUERY)).toEqual(FULL_FORM);
  });

  it('makes the To date inclusive across month and year ends', () => {
    expect(formToQuery(form({ dateTo: '2020-02-29' }))).toBe(
      'before:2020-03-01',
    );
    expect(formToQuery(form({ dateTo: '2019-12-31' }))).toBe(
      'before:2020-01-01',
    );
  });

  it('reads coarse dates as whole periods', () => {
    expect(formFromQuery('after:2020 before:2020-03')).toEqual(
      form({ dateFrom: '2020-01-01', dateTo: '2020-02-29' }),
    );
  });

  it('keeps a before date it cannot show in Has the words', () => {
    expect(formFromQuery('before:1000')).toEqual(
      form({ words: 'before:1000' }),
    );
  });

  it('keeps what no field can hold in Has the words', () => {
    const text = 'from:ada OR from:carol -from:x subject:rep* rechnung';
    expect(formFromQuery(text)).toEqual(form({ words: text }));
  });

  it('takes only the first of repeated fields', () => {
    expect(formFromQuery('from:ada from:carol')).toEqual(
      form({ from: 'ada', words: 'from:carol' }),
    );
  });

  it('reads back what it prints when a date is repeated', () => {
    const first = formFromQuery('after:2000 after:1000');

    expect(first).toEqual(
      form({ dateFrom: '1000-01-01', words: 'after:2000' }),
    );
    expect(formFromQuery(formToQuery(first))).toEqual(first);
  });

  it('reads back what it prints when a flag is repeated', () => {
    const first = formFromQuery('is:unread is:unread -is:unread');

    expect(first).toEqual(
      form({ unread: true, words: 'is:unread -is:unread' }),
    );
    expect(formFromQuery(formToQuery(first))).toEqual(first);
  });

  it('negates every term of Does not have', () => {
    expect(formToQuery(form({ exclude: 'a OR b' }))).toBe('-a -b');
  });

  it('drops quotes and surrounding whitespace', () => {
    expect(formToQuery(form({ from: ' a"da ' }))).toBe('from:ada');
    expect(formToQuery(form({ subject: '  ' }))).toBe('');
  });

  it('ignores invalid dates', () => {
    for (const dateFrom of ['0999-01-01', '2020-02-30', 'x']) {
      expect(formToQuery(form({ dateFrom }))).toBe('');
    }
    expect(formToQuery(form({ dateTo: '9999-12-31' }))).toBe('');
  });

  it('prints an empty form as an empty query', () => {
    expect(formToQuery(EMPTY_QUERY_FORM)).toBe('');
  });

  it('quotes values with spaces and colons in every field', () => {
    const source = form({
      from: 'a b:c',
      to: 'a b:c',
      subject: 'a b:c',
      words: '"a b:c"',
    });
    const query = formToQuery(source);

    expect(query).toBe('from:"a b:c" to:"a b:c" subject:"a b:c" "a b:c"');
    expect(formFromQuery(query)).toEqual(source);
  });

  it.each([
    ['umlaut', 'Müller Büro'],
    ['NFD', 'Müller Büro'],
  ])('round-trips a %s value through every field', (_name, value) => {
    const source = form({ from: value, to: value, subject: value });
    expect(formFromQuery(formToQuery(source))).toEqual(source);
  });

  it('keeps a value that ends in a star literal', () => {
    const source = form({ from: 'ada*', subject: 'rep*' });
    expect(formFromQuery(formToQuery(source))).toEqual(source);
  });

  it('keeps balanced parentheses in Has the words', () => {
    const form = formFromQuery('x (a OR b)');
    expect(form.words).toBe('x (a OR b)');
    form.attachment = true;
    expect(formToQuery(form)).toBe('x (a OR b) has:attachment');
  });

  it('keeps a term that only looks like an operator in Has the words', () => {
    const source = form({ words: '"from:x" "OR" "-a"' });
    expect(formFromQuery(formToQuery(source))).toEqual(source);
  });

  it('puts a prefix term of Does not have back without the minus', () => {
    expect(formFromQuery('-draft* -"a b"')).toEqual(
      form({ exclude: 'draft* "a b"' }),
    );
  });

  it('keeps the meaning of a query no field can hold', () => {
    const ast = parseQuery('from:ada OR from:carol text').ast;
    expect(formToAst(astToForm(ast))).toEqual(ast);
  });

  describe('term limit', () => {
    const words = (n: number) => Array.from({ length: n }, () => 'w').join(' ');

    it('accepts a form just under the limit', () => {
      const ast = formToAst(form({ words: words(MAX_FORM_TERMS) }));
      expect(withinTermLimit(ast)).toBe(true);
    });

    it('rejects a form at the limit, counting every field', () => {
      const ast = formToAst(form({ words: words(MAX_FORM_TERMS), from: 'a' }));
      expect(withinTermLimit(ast)).toBe(false);
    });
  });
});
