import { describe, it, expect, beforeAll } from 'vitest';
import { buildExtractor } from '../src/server/extractor-builder.js';
import { resultsEqual } from '../src/shared/results-utils.js';
import { ValueMap } from '../src/extractors/value-map.js';

/**
 * Covers the FHIR types the "Using CQL with FHIR" IG maps intervals onto (Conformance
 * Requirement 4.3): Interval<Integer|Long|Decimal|Quantity> as FHIR.Range and
 * Interval<Date|DateTime|Time> as FHIR.Period.
 */
const CQL_TYPE_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType';
const DATA_ABSENT_REASON_URL = 'http://hl7.org/fhir/StructureDefinition/data-absent-reason';
const TIME_PRECISION_URL = 'http://hl7.org/fhir/StructureDefinition/time-precision';
const QUANTITY_PRECISION_URL = 'http://hl7.org/fhir/StructureDefinition/quantity-precision';

const timePrecision = (code: string) => ({ extension: [{ url: TIME_PRECISION_URL, valueCode: code }] });
const quantityPrecision = (places: number) => [{ url: QUANTITY_PRECISION_URL, valueInteger: places }];

let cvl: any;
let extractor: ReturnType<typeof buildExtractor>;

beforeAll(async () => {
	// @ts-expect-error - cvl.mjs has no declaration file
	cvl = (await import('../cvl/cvl.mjs')).default;
	extractor = buildExtractor();
});

function parameters(parameter: any) {
	return { resourceType: 'Parameters', parameter: [parameter] };
}

/** Extracts a single-parameter response the way runTest does, given the expected CQL literal. */
function extractFor(parameter: any, expectedLiteral: string) {
	const expected = cvl.parse(expectedLiteral);
	const actual = extractor.extract(parameters(parameter), {
		singletonListKeys: ValueMap.singletonListKeysFromExpected(expected),
	});
	return { expected, actual };
}

function cqlType(type: string) {
	return { extension: [{ url: CQL_TYPE_URL, valueString: type }] };
}

/** Extracts and compares against the expected CQL literal. */
function matches(parameter: any, expectedLiteral: string): boolean {
	const { expected, actual } = extractFor(parameter, expectedLiteral);
	return resultsEqual(expected, actual);
}

describe('Interval<Integer|Decimal> as FHIR.Range', () => {
	it('matches an Integer interval declared by cqf-cqlType', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Integer>'),
				valueRange: { low: { value: 1 }, high: { value: 10 } },
			},
			'Interval[1, 10]'
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('matches a Decimal interval declared by cqf-cqlType', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Decimal>'),
				valueRange: { low: { value: 1.0 }, high: { value: 10.0 } },
			},
			'Interval[1.0, 10.0]'
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('yields plain numbers, not quantities, for a numeric interval', () => {
		const { actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Integer>'),
				valueRange: { low: { value: 1 }, high: { value: 10 } },
			},
			'Interval[1, 10]'
		);
		expect(actual).toEqual({ lowClosed: true, low: 1, highClosed: true, high: 10 });
	});
});

describe('Interval<Quantity> as FHIR.Range', () => {
	it('matches a dimensioned quantity interval', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				valueRange: {
					low: { value: 1, unit: 'mg', system: 'http://unitsofmeasure.org', code: 'mg' },
					high: { value: 10, unit: 'mg', system: 'http://unitsofmeasure.org', code: 'mg' },
				},
			},
			"Interval[1 'mg', 10 'mg']"
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('falls back to Quantity.unit when a boundary carries no code', () => {
		// Otherwise a dimensioned boundary is silently reduced to a unitless one.
		const { expected, actual } = extractFor(
			{
				name: 'return',
				valueRange: { low: { value: 1, unit: 'mg' }, high: { value: 10, unit: 'mg' } },
			},
			"Interval[1 'mg', 10 'mg']"
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});
});

describe('Interval<Date|DateTime|Time> as FHIR.Period', () => {
	it('matches a Date interval declared by cqf-cqlType', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Date>'),
				valuePeriod: { start: '2012-01-01T00:00:00-07:00', end: '2012-12-31T00:00:00-07:00' },
			},
			'Interval[@2012-01-01, @2012-12-31]'
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('matches a Time interval anchored to the placeholder date', () => {
		// The IG maps Interval<Time> onto a Period whose boundaries are dateTimes anchored to
		// @0001-01-01; the date and any offset are artifacts of that mapping.
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Time>'),
				valuePeriod: { start: '0001-01-01T01:00:00.000Z', end: '0001-01-01T02:00:00.000Z' },
			},
			'Interval[@T01:00:00.000, @T02:00:00.000]'
		);
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('reads an undeclared Period as Interval<DateTime>, per the IG', () => {
		// Without cqf-cqlType the point type cannot be recovered, and the IG says a value with no
		// cqlType is the FHIR type. This documents that a Date interval returned without the
		// extension does NOT match — the omission is the server's to fix, not something to guess at.
		const { expected, actual } = extractFor(
			{
				name: 'return',
				valuePeriod: { start: '2012-01-01T00:00:00-07:00', end: '2012-12-31T00:00:00-07:00' },
			},
			'Interval[@2012-01-01, @2012-12-31]'
		);
		expect(resultsEqual(expected, actual)).toBe(false);
		expect(
			resultsEqual(
				cvl.parse('Interval[@2012-01-01T00:00:00-07:00, @2012-12-31T00:00:00-07:00]'),
				actual
			)
		).toBe(true);
	});
});

describe('Period boundaries', () => {
	it('reads a boundary with a value as closed', () => {
		const actual = extractor.extract(
			parameters({ name: 'return', valuePeriod: { start: '2012-01-01', end: '2012-12-31' } })
		);
		expect(actual).toMatchObject({ lowClosed: true, highClosed: true });
	});

	it('reads an absent start as unknown, so open', () => {
		const actual = extractor.extract(
			parameters({ name: 'return', valuePeriod: { end: '2012-12-31' } })
		);
		expect(actual).toMatchObject({ lowClosed: false, low: null, highClosed: true });
	});

	it('reads an absent end as continuing indefinitely, so closed', () => {
		const actual = extractor.extract(
			parameters({ name: 'return', valuePeriod: { start: '2012-01-01' } })
		);
		expect(actual).toMatchObject({ lowClosed: true, highClosed: true, high: null });
	});

	it('treats a null start or end like an absent one, without throwing', () => {
		const actual = extractor.extract(
			parameters({ name: 'return', valuePeriod: { start: null, end: null } })
		);
		expect(actual).toMatchObject({ lowClosed: false, low: null, highClosed: true, high: null });
	});
});

describe('Range boundaries', () => {
	it('reads a boundary with a value as closed', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valueRange: { low: { value: 1, code: 'mg' }, high: { value: 10, code: 'mg' } },
			})
		);
		expect(actual).toMatchObject({ lowClosed: true, highClosed: true });
	});

	it('reads an absent low or high as unknown, so open', () => {
		expect(
			extractor.extract(parameters({ name: 'return', valueRange: { low: { value: 1, code: 'mg' } } }))
		).toMatchObject({ lowClosed: true, highClosed: false, high: null });
		expect(
			extractor.extract(parameters({ name: 'return', valueRange: { high: { value: 10, code: 'mg' } } }))
		).toMatchObject({ lowClosed: false, low: null, highClosed: true });
	});

	it('reads a numeric Range the same way', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				...cqlType('Interval<System.Integer>'),
				valueRange: { high: { value: 10 } },
			})
		);
		expect(actual).toEqual({ lowClosed: false, low: null, highClosed: true, high: 10 });
	});

	it('treats a boundary whose value is missing or null as having no value', () => {
		for (const low of [{}, { value: null, code: 'mg' }, null]) {
			const actual = extractor.extract(
				parameters({ name: 'return', valueRange: { low, high: { value: 10, code: 'mg' } } })
			);
			expect(actual).toMatchObject({ lowClosed: false, low: null });
		}
	});

	it('falls back to Quantity.unit when code is null or empty', () => {
		for (const code of [null, '']) {
			const actual = extractor.extract(
				parameters({ name: 'return', valueRange: { low: { value: 1, code, unit: 'mg' } } })
			);
			expect(actual).toMatchObject({ low: { value: 1, unit: 'mg' } });
		}
	});

	it('does not throw on a null valuePeriod or valueRange', () => {
		expect(() => extractor.extract(parameters({ name: 'return', valuePeriod: null }))).not.toThrow();
		expect(() => extractor.extract(parameters({ name: 'return', valueRange: null }))).not.toThrow();
	});
});

describe('open boundaries with a value, sent as successor / predecessor', () => {
	it('equates an open Date high with its predecessor', () => {
		const period = {
			name: 'return',
			...cqlType('Interval<System.Date>'),
			valuePeriod: { start: '2012-01-01', end: '2012-12-31' },
		};
		expect(matches(period, 'Interval[@2012-01-01, @2013-01-01)')).toBe(true);
		expect(matches(period, 'Interval[@2012-01-01, @2013-01-01]')).toBe(false);
		expect(matches(period, 'Interval[@2012-01-01, @2012-12-31)')).toBe(false);
	});

	it('steps across month ends and leap days', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Date>'),
					valuePeriod: { start: '2012-01-01', end: '2012-02-29' },
				},
				'Interval[@2012-01-01, @2012-03-01)'
			)
		).toBe(true);
	});

	it('equates an open DateTime low with its successor at millisecond precision', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.DateTime>'),
					valuePeriod: {
						start: '2012-01-01T10:00:00.001+01:00',
						end: '2012-01-01T12:00:00.000+01:00',
					},
				},
				'Interval(@2012-01-01T10:00:00.000+01:00, @2012-01-01T12:00:00.000+01:00]'
			)
		).toBe(true);
	});

	it('equates an open Time high with its predecessor', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Time>'),
					valuePeriod: { start: '0001-01-01T10:00:00.000Z', end: '0001-01-01T10:59:59.999Z' },
				},
				'Interval[@T10:00:00.000, @T11:00:00.000)'
			)
		).toBe(true);
	});

	it('equates an open Integer high with its predecessor', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Integer>'),
					valueRange: { low: { value: 1 }, high: { value: 9 } },
				},
				'Interval[1, 10)'
			)
		).toBe(true);
	});
});

describe('null boundaries', () => {
	it('reads a Period end with data-absent-reason unknown as an open null', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valuePeriod: {
					start: '2012-01-01',
					_end: { extension: [{ url: DATA_ABSENT_REASON_URL, valueCode: 'unknown' }] },
				},
			})
		);
		expect(actual).toMatchObject({ lowClosed: true, highClosed: false, high: null });
	});

	it('equates a Period start at the DateTime minimum with a closed null', () => {
		const parameter = {
			name: 'return',
			...cqlType('Interval<System.DateTime>'),
			valuePeriod: { start: '0001-01-01T00:00:00.000Z', end: '2012-01-01T00:00:00.000Z' },
		};
		expect(matches(parameter, 'Interval[null, @2012-01-01T00:00:00.000Z]')).toBe(true);
		expect(matches(parameter, 'Interval[@0001-01-01T00:00:00.000Z, @2012-01-01T00:00:00.000Z]')).toBe(true);
		expect(matches(parameter, 'Interval(null, @2012-01-01T00:00:00.000Z]')).toBe(false);
	});

	it('equates the Date minimum with a closed null, even when it carries a time part', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Date>'),
					valuePeriod: { start: '0001-01-01T00:00:00+00:00', end: '2012-01-01T00:00:00+00:00' },
				},
				'Interval[null, @2012-01-01]'
			)
		).toBe(true);
	});

	it('equates an absent Period end with an expected maximum value', () => {
		expect(
			matches(
				{ name: 'return', ...cqlType('Interval<System.Time>'), valuePeriod: { start: '0001-01-01T10:00:00.000Z' } },
				'Interval[@T10:00:00.000, @T23:59:59.999]'
			)
		).toBe(true);
	});

	it('does not equate a value near the limit with a closed null', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.DateTime>'),
					valuePeriod: { start: '0001-01-01T00:00:00.001Z', end: '2012-01-01T00:00:00.000Z' },
				},
				'Interval[null, @2012-01-01T00:00:00.000Z]'
			)
		).toBe(false);
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Integer>'),
					valueRange: { low: { value: -2147483647 }, high: { value: 5 } },
				},
				'Interval[null, 5]'
			)
		).toBe(false);
	});

	it('does not equate the maximum on the low side with a closed null', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Integer>'),
					valueRange: { low: { value: 2147483647 }, high: { value: 2147483647 } },
				},
				'Interval[null, null]'
			)
		).toBe(false);
	});

	it('equates Integer minimum and maximum with closed nulls', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Integer>'),
					valueRange: { low: { value: -2147483648 }, high: { value: 2147483647 } },
				},
				'Interval[null, null]'
			)
		).toBe(true);
	});

	it('equates the Long maximum, sent as a string or a rounded number, with a closed null', () => {
		for (const value of ['9223372036854775807', 9223372036854775807]) {
			expect(
				matches(
					{
						name: 'return',
						...cqlType('Interval<System.Long>'),
						valueRange: { low: { value: '1' }, high: { value } },
					},
					'Interval[1L, null]'
				)
			).toBe(true);
		}
	});

	it('equates the Decimal maximum with a closed null', () => {
		expect(
			matches(
				{
					name: 'return',
					...cqlType('Interval<System.Decimal>'),
					valueRange: { low: { value: 1.5 }, high: { value: 99999999999999999999.99999999 } },
				},
				'Interval[1.5, null]'
			)
		).toBe(true);
	});

	it('equates a quantity boundary at the Decimal minimum with a closed null, whatever its unit', () => {
		const parameter = {
			name: 'return',
			valueRange: {
				low: { value: -99999999999999999999.99999999, code: 'mg' },
				high: { value: 10, code: 'mg' },
			},
		};
		expect(matches(parameter, "Interval[null, 10 'mg']")).toBe(true);
		expect(matches(parameter, "Interval(null, 10 'mg']")).toBe(false);
	});

	it('reads a missing Range boundary as an open null', () => {
		expect(
			matches(
				{ name: 'return', valueRange: { low: { value: 1, code: 'mg' } } },
				"Interval[1 'mg', null)"
			)
		).toBe(true);
	});
});

describe('extractors read a closed minimum / maximum boundary as a closed null', () => {
	const extract = (parameter: any) => extractor.extract(parameters({ name: 'return', ...parameter }));

	it('converts the DateTime minimum start and maximum end', () => {
		expect(
			extract({
				...cqlType('Interval<System.DateTime>'),
				valuePeriod: { start: '0001-01-01T00:00:00.000Z', end: '9999-12-31T23:59:59.999+05:00' },
			})
		).toEqual({ lowClosed: true, low: null, highClosed: true, high: null });
	});

	it('converts the Date limits, at the precision the value carries', () => {
		expect(
			extract({
				...cqlType('Interval<System.Date>'),
				valuePeriod: { start: '0001-01-01T00:00:00+00:00', end: '9999-12' },
			})
		).toEqual({ lowClosed: true, low: null, highClosed: true, high: null });
	});

	it('converts the Time limits', () => {
		expect(
			extract({
				...cqlType('Interval<System.Time>'),
				valuePeriod: { start: '0001-01-01T00:00:00.000Z', end: '0001-01-01T23:59:59.999Z' },
			})
		).toEqual({ lowClosed: true, low: null, highClosed: true, high: null });
	});

	it('uses time-precision to find the limit at that precision', () => {
		// FHIR pads to seconds; at hour precision 23:00:00 is the maximum hour.
		expect(
			extract({
				...cqlType('Interval<System.DateTime>'),
				valuePeriod: {
					start: '2012-01-01T10:00:00Z',
					end: '9999-12-31T23:00:00Z',
					_end: timePrecision('h'),
				},
			})
		).toMatchObject({ highClosed: true, high: null });
		expect(
			extract({
				...cqlType('Interval<System.Time>'),
				valuePeriod: {
					start: '0001-01-01T10:00:00Z',
					end: '0001-01-01T23:59:00Z',
					_end: timePrecision('min'),
				},
			})
		).toMatchObject({ highClosed: true, high: null });
	});

	it('does not convert the same value without time-precision, where it is not the limit', () => {
		expect(
			extract({
				...cqlType('Interval<System.DateTime>'),
				valuePeriod: { start: '2012-01-01T10:00:00Z', end: '9999-12-31T23:00:00Z' },
			})
		).toMatchObject({ highClosed: true, high: '@9999-12-31T23:00:00Z' });
	});

	it('does not convert values short of the limit', () => {
		expect(
			extract({
				...cqlType('Interval<System.DateTime>'),
				valuePeriod: { start: '0001-01-01T00:00:00.001Z', end: '9999-12-31T23:59:59.9Z' },
			})
		).toEqual({
			lowClosed: true,
			low: '@0001-01-01T00:00:00.001Z',
			highClosed: true,
			high: '@9999-12-31T23:59:59.9Z',
		});
	});

	it('only converts the minimum on the low side and the maximum on the high side', () => {
		expect(
			extract({
				...cqlType('Interval<System.Integer>'),
				valueRange: { low: { value: 2147483647 }, high: { value: 2147483647 } },
			})
		).toEqual({ lowClosed: true, low: 2147483647, highClosed: true, high: null });
	});

	it('converts the Integer and Long limits', () => {
		expect(
			extract({
				...cqlType('Interval<System.Integer>'),
				valueRange: { low: { value: -2147483648 }, high: { value: 2147483647 } },
			})
		).toEqual({ lowClosed: true, low: null, highClosed: true, high: null });
		expect(
			extract({
				...cqlType('Interval<System.Long>'),
				valueRange: { low: { value: '-9223372036854775808' }, high: { value: '9223372036854775807' } },
			})
		).toEqual({ lowClosed: true, low: null, highClosed: true, high: null });
	});

	it('uses quantity-precision to find the Decimal limit at that precision', () => {
		const range = (high: any) =>
			extract({ ...cqlType('Interval<System.Decimal>'), valueRange: { low: { value: 1.5 }, high } });
		expect(
			range({ value: '99999999999999999999.99', extension: quantityPrecision(2) })
		).toMatchObject({ highClosed: true, high: null });
		// The digits of a string value are its precision when no extension says otherwise.
		expect(range({ value: '99999999999999999999.99' })).toMatchObject({ high: null });
		// At precision 8 the maximum is .99999999, so .99 is not it.
		expect(
			range({ value: '99999999999999999999.99', extension: quantityPrecision(8) })
		).toMatchObject({ high: 99999999999999999999.99 });
		expect(range({ value: '99999999999999999999.98' })).toMatchObject({ high: 99999999999999999999.98 });
	});

	it('converts a quantity boundary at the Decimal limit whatever its unit', () => {
		expect(
			extract({
				valueRange: {
					low: { value: '-99999999999999999999.9', code: 'mg', extension: quantityPrecision(1) },
					high: { value: 10, code: 'mg' },
				},
			})
		).toMatchObject({ lowClosed: true, low: null, high: { value: 10, unit: 'mg' } });
	});
});
