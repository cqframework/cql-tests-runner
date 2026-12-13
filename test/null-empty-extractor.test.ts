import { describe, it, expect, beforeAll } from 'vitest';
import { buildExtractor } from '../src/server/extractor-builder.js';

/**
 * The IG places the absence extensions on the *value element*. A null result has no value element
 * of its own, so an engine uses the element of the type it would have sent: `_valueString` for a
 * null String, `_valueInteger` for a null Integer, and so on. The parameter's `cqf-cqlType` names
 * that type. Lists, tuples, non-primitive types and undeclared results use `_valueBoolean`.
 */
const DATA_ABSENT = {
	extension: [
		{ url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
	],
};
const EMPTY_LIST = {
	extension: [
		{ url: 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyList', valueBoolean: true },
	],
};
const EMPTY_TUPLE = {
	extension: [
		{ url: 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyTuple', valueBoolean: true },
	],
};

let extractor: ReturnType<typeof buildExtractor>;

beforeAll(() => {
	extractor = buildExtractor();
});

function extract(parameter: any) {
	return extractor.extract({ resourceType: 'Parameters', parameter: [parameter] });
}

/** The parameter-level `extension` array declaring the result's CQL type. */
function cqlType(type: string) {
	return {
		extension: [
			{ url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType', valueString: type },
		],
	};
}

describe('absence markers with no cqf-cqlType are read from _valueBoolean', () => {
	// The shape the reference engine sends; these must keep working unchanged.
	it('reads a null result', () => {
		expect(extract({ name: 'return', _valueBoolean: DATA_ABSENT })).toBeNull();
	});

	it('reads an empty list', () => {
		expect(extract({ name: 'return', _valueBoolean: EMPTY_LIST })).toEqual([]);
	});

	it('reads an empty tuple', () => {
		expect(extract({ name: 'return', _valueBoolean: EMPTY_TUPLE })).toEqual({});
	});

	it('does not look at any other element', () => {
		expect(extract({ name: 'return', _valueString: DATA_ABSENT })).toBeUndefined();
	});
});

describe('a declared primitive cqf-cqlType selects the element', () => {
	it.each([
		['System.Boolean', '_valueBoolean'],
		['System.Integer', '_valueInteger'],
		// System.Long maps to FHIR string in R4.
		['System.Long', '_valueString'],
		['System.Decimal', '_valueDecimal'],
		['System.String', '_valueString'],
		['System.Date', '_valueDate'],
		['System.DateTime', '_valueDateTime'],
		['System.Time', '_valueTime'],
	])('reads a null %s from %s', (type, element) => {
		expect(extract({ name: 'return', ...cqlType(type), [element]: DATA_ABSENT })).toBeNull();
	});

	it('accepts the type name without the System. prefix', () => {
		expect(
			extract({ name: 'return', ...cqlType('String'), _valueString: DATA_ABSENT })
		).toBeNull();
	});

	it('does not read a marker from an element that does not match the declared type', () => {
		expect(
			extract({ name: 'return', ...cqlType('System.String'), _valueBoolean: DATA_ABSENT })
		).toBeUndefined();
		expect(
			extract({ name: 'return', ...cqlType('System.Integer'), _valueString: DATA_ABSENT })
		).toBeUndefined();
	});
});

describe('a declared non-primitive cqf-cqlType falls back to _valueBoolean', () => {
	it('reads an empty list declared as a List type', () => {
		expect(
			extract({
				name: 'return',
				...cqlType('List<System.Integer>'),
				_valueBoolean: EMPTY_LIST,
			})
		).toEqual([]);
	});

	it('reads an empty tuple declared as a Tuple type', () => {
		expect(
			extract({ name: 'return', ...cqlType('Tuple{}'), _valueBoolean: EMPTY_TUPLE })
		).toEqual({});
	});

	it('reads a null of a complex type', () => {
		expect(
			extract({ name: 'return', ...cqlType('System.Quantity'), _valueBoolean: DATA_ABSENT })
		).toBeNull();
	});

	it('does not treat an inherited property name as a primitive type', () => {
		expect(
			extract({ name: 'return', ...cqlType('constructor'), _valueBoolean: DATA_ABSENT })
		).toBeNull();
	});
});

describe('a marker outside the value element is not read', () => {
	it('ignores a marker placed on the parameter itself', () => {
		expect(extract({ name: 'return', ...DATA_ABSENT })).toBeUndefined();
	});
});

describe('a parameter that carries a value is left alone', () => {
	it('prefers the value over a contradictory absence marker', () => {
		// data-absent-reason means the value is absent; if one was sent anyway it is the result.
		expect(extract({ name: 'return', valueBoolean: true, _valueBoolean: DATA_ABSENT })).toBe(
			true
		);
	});

	it('does not claim an ordinary value', () => {
		expect(extract({ name: 'return', valueString: 'hi' })).toBe('hi');
		expect(extract({ name: 'return', valueInteger: 0 })).toBe(0);
	});

	it('does not claim a structured value', () => {
		const result = extract({
			name: 'return',
			...EMPTY_TUPLE,
			part: [{ name: 'a', valueInteger: 1 }],
		});
		expect(result).not.toEqual({});
	});
});

describe('parameters with nothing to declare', () => {
	it('passes through a parameter with no extensions', () => {
		// No value and no marker: not this extractor's business.
		expect(extract({ name: 'return' })).toBeUndefined();
	});

	it('ignores an unrelated extension', () => {
		expect(
			extract({
				name: 'return',
				_valueBoolean: {
					extension: [{ url: 'http://example.org/other', valueCode: 'unknown' }],
				},
			})
		).toBeUndefined();
	});

	it('ignores a marker whose value is false or missing', () => {
		expect(
			extract({
				name: 'return',
				_valueBoolean: {
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyList',
							valueBoolean: false,
						},
					],
				},
			})
		).toBeUndefined();
	});

	it('ignores a data-absent-reason with a code other than unknown', () => {
		expect(
			extract({
				name: 'return',
				_valueBoolean: {
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason',
							valueCode: 'masked',
						},
					],
				},
			})
		).toBeUndefined();
	});
});
