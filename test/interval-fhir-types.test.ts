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
const IS_OPEN_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-isOpen';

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

/** The extension list marking a boundary open (`true`) or closed (`false`). */
function isOpen(open: boolean) {
	return [{ url: IS_OPEN_URL, valueBoolean: open }];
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

describe('Period boundaries without cqf-isOpen', () => {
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

describe('Range boundaries without cqf-isOpen', () => {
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

describe('cqf-isOpen', () => {
	it('makes a Period boundary with a value open', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Date>'),
				valuePeriod: {
					start: '2012-01-01T00:00:00-07:00',
					end: '2013-01-01T00:00:00-07:00',
					_end: { extension: isOpen(true) },
				},
			},
			'Interval[@2012-01-01, @2013-01-01)'
		);
		expect(actual).toMatchObject({ lowClosed: true, highClosed: false });
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('makes an absent Period end open (unknown) rather than continuing indefinitely', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valuePeriod: { start: '2012-01-01', _end: { extension: isOpen(true) } },
			})
		);
		expect(actual).toMatchObject({ highClosed: false, high: null });
	});

	it('makes an absent Period start closed when false', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valuePeriod: { _start: { extension: isOpen(false) }, end: '2012-12-31' },
			})
		);
		expect(actual).toMatchObject({ lowClosed: true, low: null });
	});

	it('makes a numeric Range boundary with a value open', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				...cqlType('Interval<System.Integer>'),
				valueRange: { low: { value: 1 }, high: { value: 10, extension: isOpen(true) } },
			},
			'Interval[1, 10)'
		);
		expect(actual).toEqual({ lowClosed: true, low: 1, highClosed: false, high: 10 });
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('makes a quantity Range boundary with a value open', () => {
		const { expected, actual } = extractFor(
			{
				name: 'return',
				valueRange: {
					low: { value: 1, code: 'mg', extension: isOpen(true) },
					high: { value: 10, code: 'mg' },
				},
			},
			"Interval(1 'mg', 10 'mg']"
		);
		expect(actual).toMatchObject({ lowClosed: false, highClosed: true });
		expect(resultsEqual(expected, actual)).toBe(true);
	});

	it('makes an absent Range boundary closed when false', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valueRange: { low: { extension: isOpen(false) }, high: { value: 10, code: 'mg' } },
			})
		);
		expect(actual).toMatchObject({ lowClosed: true, low: null });
	});

	it('is ignored when its value is not a boolean', () => {
		const actual = extractor.extract(
			parameters({
				name: 'return',
				valueRange: {
					low: { value: 1, code: 'mg', extension: [{ url: IS_OPEN_URL, valueString: 'true' }] },
				},
			})
		);
		expect(actual).toMatchObject({ lowClosed: true });
	});
});
