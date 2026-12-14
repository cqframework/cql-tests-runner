import { beforeAll, describe, expect, test } from 'vitest';

import { ResultExtractor } from '../src/extractors/result-extractor.js';
import { ValueMap } from '../src/extractors/value-map.js';
import { buildExtractor } from '../src/server/extractor-builder.js';
import { resultsEqual } from '../src/shared/results-utils.js';
import { CqlTypeSyntaxError, parseCqlType } from '../src/shared/cql-type.js';

// Issue #150: honour a declared List cqf-cqlType when deciding whether a single result is a
// list. The responses below are cql-execution's wire format, captured from its test server.

const CQL_TYPE_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType';
const ABSENT = {
	extension: [
		{ url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
	],
};
const EMPTY_LIST = {
	extension: [
		{ url: 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyList', valueBoolean: true },
	],
};

let extractor: ResultExtractor;
let cvl: any;

beforeAll(async () => {
	extractor = buildExtractor();
	// @ts-expect-error - cvl.mjs has no declaration file
	cvl = (await import('../cvl/cvl.mjs')).default;
});

function typed(type: string | undefined, rest: Record<string, any>): any {
	return {
		name: 'return',
		...(type === undefined ? {} : { extension: [{ url: CQL_TYPE_URL, valueString: type }] }),
		...rest,
	};
}

function response(...returns: any[]): any {
	return { resourceType: 'Parameters', parameter: returns };
}

/** Extracts as run-test-core does, with the expected-shape hint, and compares. */
function passes(expected: string, body: any): boolean {
	const parsed = cvl.parse(expected);
	const actual = extractor.extract(body, {
		singletonListKeys: ValueMap.singletonListKeysFromExpected(parsed),
	});
	return resultsEqual(parsed, actual);
}

describe('the false passes from issue #150', () => {
	test('a declared one-element list no longer matches a scalar expectation', () => {
		expect(passes("'a'", response(typed('List<System.String>', { valueString: 'a' })))).toBe(
			false
		);
	});

	test('a declared scalar no longer matches a one-element list expectation', () => {
		expect(passes("{'a'}", response(typed('System.String', { valueString: 'a' })))).toBe(false);
	});

	test('the matching declared shapes still pass', () => {
		expect(passes("{'a'}", response(typed('List<System.String>', { valueString: 'a' })))).toBe(
			true
		);
		expect(passes("'a'", response(typed('System.String', { valueString: 'a' })))).toBe(true);
	});

	test('an undeclared single value still gets the benefit of the doubt', () => {
		const body = response(typed(undefined, { valueString: 'a' }));
		expect(passes("{'a'}", body)).toBe(true);
		expect(passes("'a'", body)).toBe(true);
	});
});

describe('a lone return with no value is left to the hint', () => {
	const absent = response(typed('List<System.Any>', { _valueBoolean: ABSENT }));

	test('Tail(null) and {null} are the same on the wire, and both pass', () => {
		expect(passes('null', absent)).toBe(true);
		expect(passes('{null}', absent)).toBe(true);
	});

	test('an empty list stays empty', () => {
		const empty = response(typed('List<System.Integer>', { _valueBoolean: EMPTY_LIST }));
		expect(extractor.extract(empty)).toStrictEqual([]);
		expect(passes('{}', empty)).toBe(true);
	});

	test('several returns, one of them null, are still a list', () => {
		expect(
			extractor.extract(
				response(
					typed('List<System.Integer>', { valueInteger: 1 }),
					typed('List<System.Integer>', { _valueBoolean: ABSENT })
				)
			)
		).toStrictEqual([1, null]);
	});
});

describe('nested lists take their shape from the parent type', () => {
	test('{{"a"}} is a list holding a one-element list', () => {
		const body = response(
			typed('List<List<System.String>>', { part: [{ name: 'element', valueString: 'a' }] })
		);
		expect(extractor.extract(body)).toStrictEqual([['a']]);
		expect(passes("{{'a'}}", body)).toBe(true);
		expect(passes("{'a'}", body)).toBe(false);
	});

	test('{{"a"}, {"b"}} keeps each inner one-element list', () => {
		const body = response(
			typed('List<List<System.String>>', { part: [{ name: 'element', valueString: 'a' }] }),
			typed('List<List<System.String>>', { part: [{ name: 'element', valueString: 'b' }] })
		);
		expect(extractor.extract(body)).toStrictEqual([['a'], ['b']]);
		expect(passes("{'a', 'b'}", body)).toBe(false);
	});

	test('a tuple field declared List<T> stays a list with one element', () => {
		const body = response(
			typed(
				'Tuple<a System.Integer, b List<System.Integer>, c Tuple<d List<System.String>, e System.String>>',
				{
					part: [
						{ name: 'a', valueInteger: 1 },
						{ name: 'b', part: [{ name: 'element', valueInteger: 2 }] },
						{
							name: 'c',
							part: [
								{ name: 'd', part: [{ name: 'element', valueString: 'x' }] },
								{ name: 'e', valueString: 'y' },
							],
						},
					],
				}
			)
		);
		expect(extractor.extract(body)).toStrictEqual({ a: 1, b: [2], c: { d: ['x'], e: 'y' } });
		expect(passes("Tuple{a: 1, b: {2}, c: Tuple{d: {'x'}, e: 'y'}}", body)).toBe(true);
		expect(passes("Tuple{a: 1, b: 2, c: Tuple{d: 'x', e: 'y'}}", body)).toBe(false);
	});

	test('a list of tuples keeps each tuple a single value', () => {
		const body = response(
			typed('List<Tuple<x List<System.Integer>, y System.Integer>>', {
				part: [
					{ name: 'x', part: [{ name: 'element', valueInteger: 1 }] },
					{ name: 'y', valueInteger: 2 },
				],
			})
		);
		expect(extractor.extract(body)).toStrictEqual([{ x: [1], y: 2 }]);
	});

	test("a tuple type in CQL's braces syntax types its fields the same way", () => {
		const body = response(
			typed('Tuple { a System.Integer, b List<System.String> }', {
				part: [
					{ name: 'a', valueInteger: 1 },
					{ name: 'b', part: [{ name: 'element', valueString: 'x' }] },
				],
			})
		);
		expect(extractor.extract(body)).toStrictEqual({ a: 1, b: ['x'] });
		expect(passes("Tuple{a: 1, b: {'x'}}", body)).toBe(true);
		expect(passes("Tuple{a: 1, b: 'x'}", body)).toBe(false);
	});
});

describe('a List type declared on the first return only', () => {
	// Using CQL with FHIR's list examples put cqf-cqlType on the first entry alone.
	const tupleEntry = (x: number, y: number) => ({
		part: [
			{ name: 'x', part: [{ name: 'element', valueInteger: x }] },
			{ name: 'y', valueInteger: y },
		],
	});

	test('applies to every return', () => {
		const body = response(
			typed('List<Tuple { x List<System.Integer>, y System.Integer }>', tupleEntry(1, 2)),
			typed(undefined, tupleEntry(3, 4))
		);
		expect(extractor.extract(body)).toStrictEqual([
			{ x: [1], y: 2 },
			{ x: [3], y: 4 },
		]);
	});

	test('does not apply when the first declares a non-list type', () => {
		// Several returns with a single-value type is contradictory, so the hint decides.
		const body = response(
			typed('System.String', { valueString: 'a' }),
			typed(undefined, { valueString: 'b' })
		);
		expect(passes("{'a', 'b'}", body)).toBe(true);
	});

	test('does not apply when a later return declares a type of its own', () => {
		// Declared on more than the first entry, every entry must agree; a mix is left to the hint.
		const body = response(
			typed('List<System.String>', { valueString: 'a' }),
			typed('System.String', { valueString: 'b' })
		);
		expect(passes("{'a', 'b'}", body)).toBe(true);
	});
});

describe('parseCqlType', () => {
	test.each([
		['System.Integer', { name: 'System.Integer', args: [] }],
		[
			'List<Interval<System.Date>>',
			{
				name: 'List',
				args: [{ name: 'Interval', args: [{ name: 'System.Date', args: [] }] }],
			},
		],
		[
			'Choice<System.Integer, System.String>',
			{
				name: 'Choice',
				args: [
					{ name: 'System.Integer', args: [] },
					{ name: 'System.String', args: [] },
				],
			},
		],
	])('%s', (text, expected) => {
		expect(parseCqlType(text)).toStrictEqual(expected);
	});

	test.each([
		'Tuple<a System.Integer, b List<System.String>>',
		'Tuple { a System.Integer, b List<System.String> }',
		'Tuple{a System.Integer,b List<System.String>}',
	])('tuple fields in %j', text => {
		const type = parseCqlType(text);
		expect(type?.name).toBe('Tuple');
		expect(type?.fields?.get('a')).toStrictEqual({ name: 'System.Integer', args: [] });
		expect(type?.fields?.get('b')?.name).toBe('List');
	});

	test('the empty tuple, as Using CQL with FHIR spells it', () => {
		expect(parseCqlType('Tuple{}')).toStrictEqual({
			name: 'Tuple',
			args: [],
			fields: new Map(),
		});
		expect(parseCqlType('Tuple { }')?.fields?.size).toBe(0);
	});

	test('a braces tuple nested in a list', () => {
		const type = parseCqlType('List<Tuple { a System.Integer }>');
		expect(type?.args[0]?.fields?.get('a')?.name).toBe('System.Integer');
	});

	// A CQL tuple type specifier has no colon after a field name. The Using CQL with FHIR examples
	// write one (the last case below is from its type mapping example result), so they error.
	test.each([
		'Tuple{a:System.Integer}',
		'Tuple { a: System.Integer, b: List<System.String> }',
		'Tuple<a: System.Integer>',
		'Tuple{a System.Integer, b:System.String}',
		'List<Tuple{x:System.Integer}>',
		'Tuple{a:}',
		'Tuple{a::System.Integer}',
		'List<Tuple{id:System.Integer,name:System.String,address:List<Tuple{street:System.String,city:System.String,state:System.String}>}>',
	])('%j errors: a tuple element has no colon', text => {
		expect(() => parseCqlType(text)).toThrow(CqlTypeSyntaxError);
	});

	test('the error names the field and the type', () => {
		expect(() => parseCqlType('Tuple{X:System.Integer,Y:System.Integer}')).toThrow(
			"cqf-cqlType 'Tuple{X:System.Integer,Y:System.Integer}' is not a CQL type specifier: " +
				"a tuple element is written 'X <type>', without a colon after 'X'"
		);
	});

	test.each([
		'',
		'List<',
		'List<System.Integer',
		'List<System.Integer>>',
		'Tuple<a>',
		'<x>',
		'Tuple<>',
		'Tuple{a System.Integer>',
		'Tuple<a System.Integer}',
		'Tuple { a }',
		'Tuple{:System.Integer}',
	])('%j is unreadable', text => {
		expect(parseCqlType(text)).toBeUndefined();
	});
});

// Issue #157: a level of parts other than a nested list's elements is a tuple, and keeps its
// field even when it has only one. The top level still returns a single `return`, or for
// Library/$evaluate a single define, bare.
describe('a tuple with one field', () => {
	const oneField = { part: [{ name: 'x', valueInteger: 1 }] };

	test('keeps its field name', () => {
		const body = response(typed(undefined, oneField));
		expect(extractor.extract(body)).toStrictEqual({ x: 1 });
		expect(passes('Tuple{x: 1}', body)).toBe(true);
		expect(passes('1', body)).toBe(false);
	});

	test('keeps it when its tuple type is declared', () => {
		const body = response(typed('Tuple { x System.Integer }', oneField));
		expect(passes('Tuple{x: 1}', body)).toBe(true);
		expect(passes('1', body)).toBe(false);
	});

	test('keeps it in a list, nested in a tuple, and as a tuple field', () => {
		expect(
			passes(
				'{Tuple{x: 1}, Tuple{x: 2}}',
				response(typed(undefined, oneField), {
					name: 'return',
					part: [{ name: 'x', valueInteger: 2 }],
				})
			)
		).toBe(true);
		expect(
			passes('{Tuple{x: 1}}', response(typed('List<Tuple { x System.Integer }>', oneField)))
		).toBe(true);
		expect(
			passes(
				'Tuple{a: Tuple{b: 1}}',
				response(
					typed(undefined, {
						part: [{ name: 'a', part: [{ name: 'b', valueInteger: 1 }] }],
					})
				)
			)
		).toBe(true);
	});

	test('keeps a lone field called element when the type declares a tuple', () => {
		const body = response(
			typed('Tuple { element System.Integer }', {
				part: [{ name: 'element', valueInteger: 1 }],
			})
		);
		expect(extractor.extract(body)).toStrictEqual({ element: 1 });
	});

	test('a single define from Library/$evaluate is still returned bare', () => {
		expect(extractor.extract(response({ name: 'Group.Test', valueInteger: 5 }))).toStrictEqual(
			5
		);
	});

	test("a nested list's single element is still a list", () => {
		const body = response(
			typed('List<List<System.Integer>>', { part: [{ name: 'element', valueInteger: 1 }] })
		);
		expect(passes('{{1}}', body)).toBe(true);
	});
});

// Also #157. Using CQL with FHIR's "Nested Empty Lists" example: an empty list is a single entry
// carrying cqf-isEmptyList, in the place where the list's elements would otherwise be. So `{}` of
// type List<List<T>> is a lone return carrying it, and `{ { } }` is a return whose one part is an
// element carrying it. Each further level of nesting adds a level of parts.
describe('empty lists nested in lists', () => {
	const emptyElement = { name: 'element', _valueBoolean: EMPTY_LIST };

	test('{} of type List<List<T>> is a lone return carrying cqf-isEmptyList', () => {
		const body = response(typed('List<List<System.Integer>>', { _valueBoolean: EMPTY_LIST }));
		expect(extractor.extract(body)).toStrictEqual([]);
		expect(passes('{}', body)).toBe(true);
		expect(passes('{{}}', body)).toBe(false);
	});

	test('{ { } } is a return whose one part is an element carrying it', () => {
		const body = response(typed('List<List<System.Integer>>', { part: [emptyElement] }));
		expect(extractor.extract(body)).toStrictEqual([[]]);
		expect(passes('{{}}', body)).toBe(true);
		expect(passes('{}', body)).toBe(false);
		expect(passes('{{{}}}', body)).toBe(false);
	});

	test('{ { { } } } adds a level of parts', () => {
		const body = response(
			typed('List<List<List<System.Integer>>>', {
				part: [{ name: 'element', part: [emptyElement] }],
			})
		);
		expect(extractor.extract(body)).toStrictEqual([[[]]]);
		expect(passes('{{{}}}', body)).toBe(true);
		expect(passes('{{}}', body)).toBe(false);
	});

	test('the same without a declared type', () => {
		expect(passes('{}', response(typed(undefined, { _valueBoolean: EMPTY_LIST })))).toBe(true);
		const nested = response(typed(undefined, { part: [emptyElement] }));
		expect(passes('{{}}', nested)).toBe(true);
		expect(passes('{{{}}}', nested)).toBe(false);
		const deeper = response(
			typed(undefined, { part: [{ name: 'element', part: [emptyElement] }] })
		);
		expect(passes('{{{}}}', deeper)).toBe(true);
	});

	test('empty and non-empty inner lists side by side', () => {
		const body = response(
			typed('List<List<System.Integer>>', { part: [{ name: 'element', valueInteger: 1 }] }),
			typed('List<List<System.Integer>>', { part: [emptyElement] })
		);
		expect(extractor.extract(body)).toStrictEqual([[1], []]);
		expect(passes('{{1}, {}}', body)).toBe(true);
		expect(
			passes(
				'{{}, {}}',
				response(
					typed('List<List<System.Integer>>', { part: [emptyElement] }),
					typed('List<List<System.Integer>>', { part: [emptyElement] })
				)
			)
		).toBe(true);
	});

	test('an empty list as a tuple field is still that field', () => {
		const body = response(
			typed('Tuple { a List<System.Integer> }', {
				part: [{ name: 'a', _valueBoolean: EMPTY_LIST }],
			})
		);
		expect(extractor.extract(body)).toStrictEqual({ a: [] });
	});
});

describe('a tuple type written with a colon', () => {
	test('makes extraction throw, so the test errors instead of falling back to the hint', () => {
		const body = response(
			typed('Tuple{x:System.Integer}', { part: [{ name: 'x', valueInteger: 1 }] })
		);
		expect(() => extractor.extract(body)).toThrow(CqlTypeSyntaxError);
	});
});
