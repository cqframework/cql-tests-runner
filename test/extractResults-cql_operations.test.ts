import { beforeAll, expect, test } from 'vitest';

import { ResultExtractor } from '../src/extractors/result-extractor.js';
import { ValueMap } from '../src/extractors/value-map.js';
import { buildExtractor } from '../src/server/extractor-builder.js';
import { getIntervalMeta, numericIntervalPointTypeOf } from '../src/shared/interval-utils.js';

const CQL_TYPE_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType';
const PRECISION_URL = 'http://hl7.org/fhir/StructureDefinition/quantity-precision';
const UCUM_SYSTEM = 'http://unitsofmeasure.org';

let extractor: ResultExtractor | null = null;

beforeAll(() => {
	extractor = buildExtractor();
});

function extractRange(range: any, extension?: any[]): any {
	return extractor!.extract({
		resourceType: 'Parameters',
		parameter: [
			{
				name: 'return',
				...(extension === undefined ? {} : { extension: extension }),
				valueRange: range,
			},
		],
	});
}

test('boolean response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueBoolean: true,
				},
			],
		})
	).toBe(true);
});

test('integer response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueInteger: 1,
				},
			],
		})
	).toBe(1);
});

test('decimal(0.1) response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDecimal: 0.1,
				},
			],
		})
	).toBe(0.1);
});

test('decimal(1.0) response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDecimal: 1.0,
				},
			],
		})
	).toBe(1.0);
});

test('decimal(1.1) response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDecimal: 1.1,
				},
			],
		})
	).toBe(1.1);
});

test('decimal(-0.1) response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDecimal: -0.1,
				},
			],
		})
	).toBe(-0.1);
});

test('string response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueString: 'abc',
				},
			],
		})
	).toBe('abc');
});

test('singleton list-typed return stays array when singletonListKeys includes return (issue #82)', () => {
	expect(
		extractor!.extract(
			{
				resourceType: 'Parameters',
				parameter: [
					{
						name: 'return',
						valueString: 'a',
					},
				],
			},
			{ singletonListKeys: new Set(['return']) }
		)
	).toEqual(['a']);
});

test('FHIR empty list stays [] when expected is empty list (issue #90)', () => {
	const emptyListParameters = {
		resourceType: 'Parameters',
		parameter: [
			{
				name: 'return',
				extension: [
					{
						url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
						valueString: 'List<System.Any>',
					},
				],
				_valueBoolean: {
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyList',
							valueBoolean: true,
						},
					],
				},
			},
		],
	};
	expect(
		extractor!.extract(emptyListParameters, {
			singletonListKeys: ValueMap.singletonListKeysFromExpected([]),
		})
	).toEqual([]);
});

test('date response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDate: '2025-01-01',
				},
			],
		})
	).toBe('@2025-01-01');
});

test('datetime response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDate: '2025-01-01T12:34:56.789',
				},
			],
		})
	).toBe('@2025-01-01T12:34:56.789');
});

test('time response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueTime: '12:30:00.000',
				},
			],
		})
	).toBe('@T12:30:00.000');
});

const TIME_PRECISION_URL = 'http://hl7.org/fhir/StructureDefinition/time-precision';

function timePrecision(code: string): any {
	return { extension: [{ url: TIME_PRECISION_URL, valueCode: code }] };
}

// FHIR dateTime requires minutes and seconds once an hour is present, so an engine
// emitting valid FHIR zero-pads an hour- or minute-precision CQL DateTime and declares
// the real precision in the time-precision extension on the primitive element.
test('dateTime with hour time-precision drops the padded minutes and seconds', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10T10:00:00Z',
					_valueDateTime: timePrecision('h'),
				},
			],
		})
	).toBe('@2005-05-10T10Z');
});

test('dateTime with minute time-precision drops the padded seconds and keeps the offset', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10T05:10:00-05:00',
					_valueDateTime: timePrecision('min'),
				},
			],
		})
	).toBe('@2005-05-10T05:10-05:00');
});

test('dateTime with second time-precision drops a padded fraction only', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10T05:10:30.000',
					_valueDateTime: timePrecision('s'),
				},
			],
		})
	).toBe('@2005-05-10T05:10:30');
});

test('dateTime with millisecond time-precision is unchanged', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10T05:10:30.955Z',
					_valueDateTime: timePrecision('ms'),
				},
			],
		})
	).toBe('@2005-05-10T05:10:30.955Z');
});

test('dateTime with an unknown time-precision code is unchanged', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10T10:00:00Z',
					_valueDateTime: timePrecision('d'),
				},
			],
		})
	).toBe('@2005-05-10T10:00:00Z');
});

test('date-only dateTime ignores a time-precision extension', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDateTime: '2005-05-10',
					_valueDateTime: timePrecision('h'),
				},
			],
		})
	).toBe('@2005-05-10T');
});

test('time with hour time-precision drops the padded minutes and seconds', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueTime: '10:00:00',
					_valueTime: timePrecision('h'),
				},
			],
		})
	).toBe('@T10');
});

test('time with minute time-precision drops the padded seconds', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueTime: '10:30:00',
					_valueTime: timePrecision('min'),
				},
			],
		})
	).toBe('@T10:30');
});

test('list of times with hour time-precision yields hour literals', () => {
	const hourTime = (value: string) => ({
		name: 'return',
		extension: [{ url: CQL_TYPE_URL, valueString: 'List<System.Time>' }],
		valueTime: value,
		_valueTime: timePrecision('h'),
	});
	expect(
		extractor!.extract(
			{
				resourceType: 'Parameters',
				parameter: [hourTime('10:00:00'), hourTime('11:00:00'), hourTime('12:00:00')],
			},
			{ singletonListKeys: new Set(['return']) }
		)
	).toStrictEqual(['@T10', '@T11', '@T12']);
});

test('quantity response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueQuantity: {
						value: 123,
						unit: 'kg',
						system: 'http://unitsofmeasure.org',
						code: 'kg',
					},
				},
			],
		})
	).toStrictEqual({ value: 123, unit: 'kg' });
});

test('ratio of integers response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueRatio: {
						numerator: {
							value: 1,
							unit: '1',
							system: 'http://unitsofmeasure.org',
							code: '1',
						},
						denominator: {
							value: 2,
							unit: '1',
							system: 'http://unitsofmeasure.org',
							code: '1',
						},
					},
				},
			],
		})
	).toStrictEqual({ numerator: { value: 1, unit: '1' }, denominator: { value: 2, unit: '1' } });
});

test('ratio of quantity response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueRatio: {
						numerator: {
							value: 1,
							unit: 'ml',
							system: 'http://unitsofmeasure.org',
							code: 'ml',
						},
						denominator: {
							value: 2,
							unit: 'ml',
							system: 'http://unitsofmeasure.org',
							code: 'ml',
						},
					},
				},
			],
		})
	).toStrictEqual({ numerator: { value: 1, unit: 'ml' }, denominator: { value: 2, unit: 'ml' } });
});

test('null response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					_valueBoolean: {
						extension: [
							{
								url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason',
								valueCode: 'unknown',
							},
						],
					},
				},
			],
		})
	).toBe(null);
});

test('error response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'evaluation error',
					resource: {
						resourceType: 'OperationOutcome',
						issue: [
							{
								severity: 'error',
								details: {
									text: 'library expression loaded, but had errors: Could not resolve call to operator Expand with signature (list<interval<System.Integer>>,System.Decimal).',
								},
							},
						],
					},
				},
			],
		})
	).toBe(
		'EvaluationError:library expression loaded, but had errors: Could not resolve call to operator Expand with signature (list<interval<System.Integer>>,System.Decimal).'
	);
});

test('evaluation error uses diagnostics when details.text is absent', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'evaluation error',
					resource: {
						resourceType: 'OperationOutcome',
						issue: [{ severity: 'error', diagnostics: 'CQL engine message' }],
					},
				},
			],
		})
	).toBe('EvaluationError:CQL engine message');
});

test('evaluation error does not throw when resource shape is minimal', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'evaluation error',
					resource: { resourceType: 'OperationOutcome', issue: [] },
				},
			],
		})
	).toBe('EvaluationError:{"resourceType":"OperationOutcome","issue":[]}');
});

test('period datetime response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valuePeriod: {
						start: '2025-01-01T00:00:00-05:00',
						end: '2025-12-31T00:00:00-05:00',
					},
				},
			],
		})
	).toStrictEqual({
		low: '@2025-01-01T00:00:00-05:00',
		lowClosed: true,
		high: '@2025-12-31T00:00:00-05:00',
		highClosed: true,
	});
});

// A Period boundary coarser than seconds is zero-padded like any FHIR dateTime, with the
// real precision declared on the `_start`/`_end` companion element.
test('period boundaries honour a time-precision extension on _start and _end', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valuePeriod: {
						start: '2012-01-01T10:00:00Z',
						_start: timePrecision('h'),
						end: '2012-01-01T12:30:00Z',
						_end: timePrecision('min'),
					},
				},
			],
		})
	).toStrictEqual({
		low: '@2012-01-01T10Z',
		lowClosed: true,
		high: '@2012-01-01T12:30Z',
		highClosed: true,
	});
});

test('Interval<System.Time> period boundaries honour a time-precision extension', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [{ url: CQL_TYPE_URL, valueString: 'Interval<System.Time>' }],
					valuePeriod: {
						start: '0001-01-01T10:00:00Z',
						_start: timePrecision('h'),
						end: '0001-01-01T10:00:00Z',
						_end: timePrecision('h'),
					},
				},
			],
		})
	).toStrictEqual({
		low: '@T10',
		lowClosed: true,
		high: '@T10',
		highClosed: true,
	});
});

// FHIR Period boundaries are dateTimes, so an Interval<System.Time> arrives with its
// times anchored to a placeholder date; the cqf-cqlType extension identifies the real
// point type and the date anchor is stripped back off.
test('period with Interval<System.Time> cqlType yields time literals', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.Time>',
						},
					],
					valuePeriod: {
						start: '0001-01-01T01:00:00.000',
						end: '0001-01-01T23:59:59.599',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@T01:00:00.000',
		highClosed: true,
		high: '@T23:59:59.599',
	});
});

test('time interval cqlType matches without the System prefix and strips offsets', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<Time>',
						},
					],
					valuePeriod: {
						start: '0001-01-01T01:00:00.000+00:00',
						end: '0001-01-01T23:59:59.599Z',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@T01:00:00.000',
		highClosed: true,
		high: '@T23:59:59.599',
	});
});

test('time interval with a missing boundary keeps the null/closed handling', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.Time>',
						},
					],
					valuePeriod: {
						end: '0001-01-01T23:59:59.599',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: false,
		low: null,
		highClosed: true,
		high: '@T23:59:59.599',
	});
});

// A date interval's Period boundaries are date strings (or dateTimes with an anchored
// time part); without the cqf-cqlType extension they would be formatted as DateTime
// literals (@2018-01-01T), which never match expected Date literals (@2018-01-01).
test('period with Interval<System.Date> cqlType yields date literals', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.Date>',
						},
					],
					valuePeriod: {
						start: '2018-01-01',
						end: '2018-01-04',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2018-01-01',
		highClosed: true,
		high: '@2018-01-04',
	});
});

// cqf-cqlType's context of use is ParameterDefinition, Parameters.parameter,
// Parameters.parameter.part and Extension: not a Period. One on the Period is ignored, so the
// Period is read as an Interval<DateTime>, and a Date interval test fails as it should.
test('a cqlType extension on the Period itself is ignored', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valuePeriod: {
						extension: [
							{
								url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
								valueString: 'Interval<System.Date>',
							},
						],
						start: '2018-01-01',
						end: '2018-01-04',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2018-01-01T',
		highClosed: true,
		high: '@2018-01-04T',
	});
});

test("the parameter's cqlType decides, whatever type the Period carries", () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.DateTime>',
						},
					],
					valuePeriod: {
						extension: [
							{
								url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
								valueString: 'Interval<System.Date>',
							},
						],
						start: '2018-01-01',
						end: '2018-01-04',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2018-01-01T',
		highClosed: true,
		high: '@2018-01-04T',
	});
});

test("a parameter's Interval<System.Date> wins over a Period's Interval<System.DateTime>", () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.Date>',
						},
					],
					valuePeriod: {
						extension: [
							{
								url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
								valueString: 'Interval<System.DateTime>',
							},
						],
						start: '2018-01-01',
						end: '2018-01-04',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2018-01-01',
		highClosed: true,
		high: '@2018-01-04',
	});
});

test('date interval strips an anchored time part from Period boundaries', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<Date>',
						},
					],
					valuePeriod: {
						start: '2018-01-01T00:00:00.000',
						end: '2018-01-04T00:00:00.000',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2018-01-01',
		highClosed: true,
		high: '@2018-01-04',
	});
});

test('list of date intervals (ExpandPerDay) yields date-literal boundaries', () => {
	const dateInterval = (start: string, end: string) => ({
		name: 'return',
		extension: [
			{
				url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
				valueString: 'List<Interval<System.Date>>',
			},
		],
		valuePeriod: { start: start, end: end },
	});

	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				dateInterval('2018-01-01', '2018-01-01'),
				dateInterval('2018-01-02', '2018-01-02'),
				dateInterval('2018-01-03', '2018-01-03'),
				dateInterval('2018-01-04', '2018-01-04'),
			],
		})
	).toStrictEqual([
		{ lowClosed: true, low: '@2018-01-01', highClosed: true, high: '@2018-01-01' },
		{ lowClosed: true, low: '@2018-01-02', highClosed: true, high: '@2018-01-02' },
		{ lowClosed: true, low: '@2018-01-03', highClosed: true, high: '@2018-01-03' },
		{ lowClosed: true, low: '@2018-01-04', highClosed: true, high: '@2018-01-04' },
	]);
});

test('period with a non-time cqlType still yields datetime literals', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType',
							valueString: 'Interval<System.DateTime>',
						},
					],
					valuePeriod: {
						start: '2025-01-01T00:00:00-05:00',
						end: '2025-12-31T00:00:00-05:00',
					},
				},
			],
		})
	).toStrictEqual({
		lowClosed: true,
		low: '@2025-01-01T00:00:00-05:00',
		highClosed: true,
		high: '@2025-12-31T00:00:00-05:00',
	});
});

test('singleton list of time intervals yields time-literal boundaries', () => {
	expect(
		extractor!.extract(
			{
				resourceType: 'Parameters',
				parameter: [
					{
						name: 'return',
						extension: [
							{
								url: CQL_TYPE_URL,
								valueString: 'List<Interval<Time>>',
							},
						],
						valuePeriod: {
							start: '0001-01-01T01:00:00.000+00:00',
							end: '0001-01-01T23:59:59.599Z',
						},
					},
				],
			},
			{ singletonListKeys: new Set(['return']) }
		)
	).toStrictEqual([
		{
			lowClosed: true,
			low: '@T01:00:00.000',
			highClosed: true,
			high: '@T23:59:59.599',
		},
	]);
});

test('list of datetime intervals yields datetime-literal boundaries', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{
							url: CQL_TYPE_URL,
							valueString: 'List<Interval<System.DateTime>>',
						},
					],
					valuePeriod: {
						start: '2025-01-01T00:00:00-05:00',
						end: '2025-12-31T00:00:00-05:00',
					},
				},
			],
		})
	).toStrictEqual([
		{
			lowClosed: true,
			low: '@2025-01-01T00:00:00-05:00',
			highClosed: true,
			high: '@2025-12-31T00:00:00-05:00',
		},
	]);
});

test('code response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueCoding: {
						system: 'http://loinc.org',
						version: '1.0',
						code: '8480-6',
						display: 'Systolic blood pressure',
					},
				},
			],
		})
	).toStrictEqual({
		code: '8480-6',
		display: 'Systolic blood pressure',
		system: 'http://loinc.org',
		version: '1.0',
	});
});

test('code response check missing properties', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueCoding: {
						system: 'http://loinc.org',
						code: '8480-6',
						display: 'Systolic blood pressure',
					},
				},
			],
		})
	).toStrictEqual({
		code: '8480-6',
		display: 'Systolic blood pressure',
		system: 'http://loinc.org',
	});
});

test('concept response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueCodeableConcept: {
						coding: [
							{
								system: 'http://loinc.org',
								version: '1.0',
								code: '8480-6',
								display: 'Systolic blood pressure',
							},
							{
								system: 'http://loinc.org',
								version: '1.0',
								code: '8462-4',
								display: 'Diastolic blood pressure',
							},
						],
					},
				},
			],
		})
	).toStrictEqual({
		codes: [
			{
				code: '8480-6',
				display: 'Systolic blood pressure',
				system: 'http://loinc.org',
				version: '1.0',
			},
			{
				code: '8462-4',
				display: 'Diastolic blood pressure',
				system: 'http://loinc.org',
				version: '1.0',
			},
		],
		display: undefined,
	});
});

test('tuple response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					part: [
						{
							name: 'name',
							valueString: 'Patrick',
						},
						{
							name: 'birthDate',
							valueDate: '2014-01-01',
						},
					],
				},
			],
		})
	).toStrictEqual({ name: 'Patrick', birthDate: '@2014-01-01' });
});

test('tuple response carries no interval metadata', () => {
	const result = extractor!.extract({
		resourceType: 'Parameters',
		parameter: [
			{
				name: 'return',
				part: [
					{
						name: 'name',
						valueString: 'Patrick',
					},
					{
						name: 'birthDate',
						valueDate: '2014-01-01',
					},
				],
			},
		],
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('list of integers response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueInteger: 1,
				},
				{
					name: 'return',
					valueInteger: 2,
				},
				{
					name: 'return',
					valueInteger: 3,
				},
			],
		})
	).toStrictEqual([1, 2, 3]);
});

test('list of decimals response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueDecimal: 1.0,
				},
				{
					name: 'return',
					valueDecimal: 2.0,
				},
				{
					name: 'return',
					valueDecimal: 3.0,
				},
			],
		})
	).toStrictEqual([1.0, 2.0, 3.0]);
});

test('list of strings response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					valueString: 'a',
				},
				{
					name: 'return',
					valueString: 'b',
				},
				{
					name: 'return',
					valueString: 'c',
				},
			],
		})
	).toStrictEqual(['a', 'b', 'c']);
});

test('nested list of integers response check', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					part: [
						{
							name: 'element',
							valueInteger: 1,
						},
						{
							name: 'element',
							valueInteger: 2,
						},
						{
							name: 'element',
							valueInteger: 3,
						},
					],
				},
				{
					name: 'return',
					part: [
						{
							name: 'element',
							valueInteger: 4,
						},
						{
							name: 'element',
							valueInteger: 5,
						},
						{
							name: 'element',
							valueInteger: 6,
						},
					],
				},
			],
		})
	).toStrictEqual([
		[1, 2, 3],
		[4, 5, 6],
	]);
});

// Numeric intervals mapped to Range with unity-coded boundaries (FHIR-56226)

test('numeric range point types support scalar, interval, and one direct List wrapper', () => {
	expect(numericIntervalPointTypeOf('System.Integer')).toBe('Integer');
	expect(numericIntervalPointTypeOf('Decimal')).toBe('Decimal');
	expect(numericIntervalPointTypeOf('System.Long')).toBe('Long');
	expect(numericIntervalPointTypeOf('List<System.Integer>')).toBe('Integer');
	expect(numericIntervalPointTypeOf('List<Decimal>')).toBe('Decimal');
	expect(numericIntervalPointTypeOf('List<System.Long>')).toBe('Long');
	expect(numericIntervalPointTypeOf('List<Interval<System.Integer>>')).toBe('Integer');
	expect(numericIntervalPointTypeOf('List<Interval<Decimal>>')).toBe('Decimal');
	expect(numericIntervalPointTypeOf('List<Interval<System.Long>>')).toBe('Long');
	expect(numericIntervalPointTypeOf('System.Quantity')).toBeUndefined();
	expect(numericIntervalPointTypeOf('List<System.Quantity>')).toBeUndefined();
	expect(numericIntervalPointTypeOf('List<Interval<System.Quantity>>')).toBeUndefined();
	expect(numericIntervalPointTypeOf('List<List<System.Integer>>')).toBeUndefined();
	expect(numericIntervalPointTypeOf('List<List<Interval<System.Integer>>>')).toBeUndefined();
	expect(numericIntervalPointTypeOf('List<Interval<System.Integer>')).toBeUndefined();
});

test('decimal interval response check (precision extension on the quantity)', () => {
	const result = extractRange(
		{
			low: {
				value: 1.0,
				system: UCUM_SYSTEM,
				code: '1',
				extension: [{ url: PRECISION_URL, valueInteger: 1 }],
			},
			high: {
				value: 1.3,
				system: UCUM_SYSTEM,
				code: '1',
				extension: [{ url: PRECISION_URL, valueInteger: 1 }],
			},
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }]
	);
	expect(result).toStrictEqual({ lowClosed: true, low: 1.0, highClosed: true, high: 1.3 });
	expect(getIntervalMeta(result)).toStrictEqual({
		pointType: 'Decimal',
		lowPrecision: 1,
		highPrecision: 1,
	});
});

test('decimal interval response check (precision extension on Quantity.value)', () => {
	const result = extractRange(
		{
			low: {
				value: 1.0,
				system: UCUM_SYSTEM,
				code: '1',
				_value: { extension: [{ url: PRECISION_URL, valueInteger: 1 }] },
			},
			high: {
				value: 1.3,
				system: UCUM_SYSTEM,
				code: '1',
				_value: { extension: [{ url: PRECISION_URL, valueInteger: 1 }] },
			},
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }]
	);
	expect(result).toStrictEqual({ lowClosed: true, low: 1.0, highClosed: true, high: 1.3 });
	expect(getIntervalMeta(result)).toStrictEqual({
		pointType: 'Decimal',
		lowPrecision: 1,
		highPrecision: 1,
	});
});

test('integer interval response check (typed by the cqlType extension)', () => {
	const result = extractRange(
		{
			low: { value: 1, system: UCUM_SYSTEM, code: '1' },
			high: { value: 3, system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Integer>' }]
	);
	expect(result).toStrictEqual({ lowClosed: true, low: 1, highClosed: true, high: 3 });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Integer' });
});

// cqf-cqlType's context of use is ParameterDefinition, Parameters.parameter,
// Parameters.parameter.part and Extension: not a Range. One on the Range is ignored, so the
// Range is read as an Interval<Quantity>, and a numeric interval test fails as it should.
test('a cqlType extension on the Range itself is ignored', () => {
	const result = extractRange({
		extension: [{ url: CQL_TYPE_URL, valueString: 'Interval<System.Integer>' }],
		low: { value: 5 },
		high: { value: 10 },
	});
	expect(result).toStrictEqual({
		lowClosed: true,
		low: { value: 5, unit: null },
		highClosed: true,
		high: { value: 10, unit: null },
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('a Decimal cqlType on the Range is ignored, whatever precision the boundaries carry', () => {
	const result = extractRange({
		extension: [{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }],
		low: { value: 1.0, _value: { extension: [{ url: PRECISION_URL, valueInteger: 1 }] } },
		high: { value: 1.3, _value: { extension: [{ url: PRECISION_URL, valueInteger: 1 }] } },
	});
	expect(result).toStrictEqual({
		lowClosed: true,
		low: { value: 1.0, unit: null },
		highClosed: true,
		high: { value: 1.3, unit: null },
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test("the parameter's cqlType decides, whatever type the Range carries", () => {
	const range = (type: string) => ({
		extension: [{ url: CQL_TYPE_URL, valueString: type }],
		low: { value: 5 },
		high: { value: 10 },
	});
	const integer = extractRange(range('Interval<System.Quantity>'), [
		{ url: CQL_TYPE_URL, valueString: 'Interval<System.Integer>' },
	]);
	expect(integer).toStrictEqual({ lowClosed: true, low: 5, highClosed: true, high: 10 });
	expect(getIntervalMeta(integer)).toStrictEqual({ pointType: 'Integer' });

	const quantity = extractRange(range('Interval<System.Integer>'), [
		{ url: CQL_TYPE_URL, valueString: 'Interval<System.Quantity>' },
	]);
	expect(getIntervalMeta(quantity)).toBeUndefined();
	expect(quantity.low).toStrictEqual({ value: 5, unit: null });
});

test('integer uncertainty range uses its scalar declared point type', () => {
	const result = extractRange(
		{
			low: { value: 18, system: UCUM_SYSTEM, code: '1' },
			high: { value: 49, system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'System.Integer' }]
	);

	expect(result).toStrictEqual({ lowClosed: true, low: 18, highClosed: true, high: 49 });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Integer' });
});

test('decimal and long uncertainty ranges preserve point-specific conversion', () => {
	const decimalResult = extractRange(
		{
			low: {
				value: '1.0',
				system: UCUM_SYSTEM,
				code: '1',
				_value: { extension: [{ url: PRECISION_URL, valueInteger: 1 }] },
			},
			high: {
				value: '1.40',
				system: UCUM_SYSTEM,
				code: '1',
				_value: { extension: [{ url: PRECISION_URL, valueInteger: 2 }] },
			},
		},
		[{ url: CQL_TYPE_URL, valueString: 'System.Decimal' }]
	);
	expect(decimalResult).toStrictEqual({
		lowClosed: true,
		low: 1.0,
		highClosed: true,
		high: 1.4,
	});
	expect(getIntervalMeta(decimalResult)).toStrictEqual({
		pointType: 'Decimal',
		lowPrecision: 1,
		highPrecision: 2,
	});

	const longResult = extractRange(
		{
			low: { value: '1', system: UCUM_SYSTEM, code: '1' },
			high: { value: '9007199254740995', system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'System.Long' }]
	);
	expect(longResult).toStrictEqual({
		lowClosed: true,
		low: 1n,
		highClosed: true,
		high: 9007199254740995n,
	});
	expect(getIntervalMeta(longResult)).toStrictEqual({ pointType: 'Long' });
});

test('ordinary numeric scalar with a cqlType extension remains scalar', () => {
	expect(
		extractor!.extract({
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [{ url: CQL_TYPE_URL, valueString: 'System.Integer' }],
					valueInteger: 18,
				},
			],
		})
	).toBe(18);
});

test('lists of integer uncertainties retain singleton and repeated cardinality', () => {
	const rangeParameter = (low: number, high: number) => ({
		name: 'return',
		extension: [{ url: CQL_TYPE_URL, valueString: 'List<System.Integer>' }],
		valueRange: {
			low: { value: low, system: UCUM_SYSTEM, code: '1' },
			high: { value: high, system: UCUM_SYSTEM, code: '1' },
		},
	});

	const singleton = extractor!.extract(
		{ resourceType: 'Parameters', parameter: [rangeParameter(18, 49)] },
		{ singletonListKeys: new Set(['return']) }
	);
	expect(singleton).toStrictEqual([{ lowClosed: true, low: 18, highClosed: true, high: 49 }]);
	expect(getIntervalMeta(singleton[0])).toStrictEqual({ pointType: 'Integer' });

	const repeated = extractor!.extract({
		resourceType: 'Parameters',
		parameter: [rangeParameter(1, 3), rangeParameter(5, 8)],
	});
	expect(repeated).toStrictEqual([
		{ lowClosed: true, low: 1, highClosed: true, high: 3 },
		{ lowClosed: true, low: 5, highClosed: true, high: 8 },
	]);
	expect(repeated.map(getIntervalMeta)).toStrictEqual([
		{ pointType: 'Integer' },
		{ pointType: 'Integer' },
	]);
});

test('singleton list of integer intervals extracts numeric boundaries and precision', () => {
	const result = extractor!.extract(
		{
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'return',
					extension: [
						{ url: CQL_TYPE_URL, valueString: 'List<Interval<System.Integer>>' },
					],
					valueRange: {
						low: { value: 1, system: UCUM_SYSTEM, code: '1' },
						high: { value: 19, system: UCUM_SYSTEM, code: '1' },
					},
				},
			],
		},
		{ singletonListKeys: new Set(['return']) }
	);

	expect(result).toStrictEqual([{ lowClosed: true, low: 1, highClosed: true, high: 19 }]);
	expect(getIntervalMeta(result[0])).toStrictEqual({ pointType: 'Integer' });
});

test('repeated list interval parameters each extract as numeric intervals', () => {
	const rangeParameter = (low: number, high: number) => ({
		name: 'return',
		extension: [{ url: CQL_TYPE_URL, valueString: 'List<Interval<System.Integer>>' }],
		valueRange: {
			low: { value: low, system: UCUM_SYSTEM, code: '1' },
			high: { value: high, system: UCUM_SYSTEM, code: '1' },
		},
	});
	const result = extractor!.extract({
		resourceType: 'Parameters',
		parameter: [rangeParameter(1, 3), rangeParameter(5, 8)],
	});

	expect(result).toStrictEqual([
		{ lowClosed: true, low: 1, highClosed: true, high: 3 },
		{ lowClosed: true, low: 5, highClosed: true, high: 8 },
	]);
	expect(result.map(getIntervalMeta)).toStrictEqual([
		{ pointType: 'Integer' },
		{ pointType: 'Integer' },
	]);
});

test('numeric interval response check with string-encoded boundary values', () => {
	const result = extractRange(
		{
			low: { value: '1.0', system: UCUM_SYSTEM, code: '1' },
			high: { value: '1.40', system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }]
	);
	expect(result).toStrictEqual({ lowClosed: true, low: 1.0, highClosed: true, high: 1.4 });
	expect(getIntervalMeta(result)).toStrictEqual({
		pointType: 'Decimal',
		lowPrecision: 1,
		highPrecision: 2,
	});
});

test('half-open numeric interval response check (no high boundary)', () => {
	const result = extractRange({ low: { value: 1, system: UCUM_SYSTEM, code: '1' } }, [
		{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' },
	]);
	expect(result).toStrictEqual({ lowClosed: true, low: 1, highClosed: false, high: null });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Decimal' });
});

test('quantity interval response check still yields quantity boundaries', () => {
	const result = extractRange({
		low: { value: 1, unit: 'ml', system: UCUM_SYSTEM, code: 'ml' },
		high: { value: 2, unit: 'ml', system: UCUM_SYSTEM, code: 'ml' },
	});
	expect(result).toStrictEqual({
		lowClosed: true,
		low: { value: 1, unit: 'ml' },
		highClosed: true,
		high: { value: 2, unit: 'ml' },
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('quantity interval declared by cqlType is not treated as numeric', () => {
	const result = extractRange(
		{
			low: { value: 1, system: UCUM_SYSTEM, code: '1' },
			high: { value: 2, system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Quantity>' }]
	);
	expect(result).toStrictEqual({
		lowClosed: true,
		low: { value: 1, unit: '1' },
		highClosed: true,
		high: { value: 2, unit: '1' },
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('list of quantity intervals is not treated as numeric', () => {
	const result = extractRange(
		{
			low: { value: 1, system: UCUM_SYSTEM, code: '1' },
			high: { value: 2, system: UCUM_SYSTEM, code: '1' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'List<Interval<System.Quantity>>' }]
	);
	// A one-element list: the declared List type keeps it a list (issue #150).
	expect(result).toStrictEqual([
		{
			lowClosed: true,
			low: { value: 1, unit: '1' },
			highClosed: true,
			high: { value: 2, unit: '1' },
		},
	]);
	expect(getIntervalMeta(result[0])).toBeUndefined();
});

test.each(['System.Quantity', 'List<System.Quantity>'])(
	'%s uncertainty range is not treated as numeric',
	declaredType => {
		const result = extractRange(
			{
				low: { value: 1, system: UCUM_SYSTEM, code: '1' },
				high: { value: 2, system: UCUM_SYSTEM, code: '1' },
			},
			[{ url: CQL_TYPE_URL, valueString: declaredType }]
		);
		const range = {
			lowClosed: true,
			low: { value: 1, unit: '1' },
			highClosed: true,
			high: { value: 2, unit: '1' },
		};
		// A declared List type keeps the single range a one-element list (issue #150).
		const isList = declaredType.startsWith('List<');
		expect(result).toStrictEqual(isList ? [range] : range);
		expect(getIntervalMeta(isList ? result[0] : result)).toBeUndefined();
	}
);

test('unity-coded range without a cqlType extension stays a quantity interval', () => {
	// Strict detection: unity coding alone does not identify a numeric interval, so the
	// range falls through to QuantityIntervalExtractor.
	const result = extractRange({
		low: { value: 1, system: UCUM_SYSTEM, code: '1' },
		high: { value: 2, system: UCUM_SYSTEM, code: '1' },
	});
	expect(result).toStrictEqual({
		lowClosed: true,
		low: { value: 1, unit: '1' },
		highClosed: true,
		high: { value: 2, unit: '1' },
	});
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('boundary without a usable numeric value is treated as absent', () => {
	// A present boundary quantity whose value is missing or not numeric must not produce
	// a closed boundary with an unusable value (PR #110 review).
	const result = extractRange(
		{
			low: { value: 'abc', code: '1', system: 'http://unitsofmeasure.org' },
			high: { value: 2, code: '1', system: 'http://unitsofmeasure.org' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }]
	);

	expect(result).toStrictEqual({ lowClosed: false, low: null, highClosed: true, high: 2 });

	expect(
		extractRange(
			{
				low: { value: 1, code: '1', system: 'http://unitsofmeasure.org' },
				high: { value: true, code: '1', system: 'http://unitsofmeasure.org' },
			},
			[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Decimal>' }]
		)
	).toStrictEqual({ lowClosed: true, low: 1, highClosed: false, high: null });
});

test('long interval boundaries extract as BigInt', () => {
	// Number() would round above 2^53; string-encoded Long values must stay exact.
	const result = extractRange(
		{
			low: { value: '1', code: '1', system: 'http://unitsofmeasure.org' },
			high: { value: '9007199254740995', code: '1', system: 'http://unitsofmeasure.org' },
		},
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Long>' }]
	);

	expect(result).toStrictEqual({
		lowClosed: true,
		low: 1n,
		highClosed: true,
		high: 9007199254740995n,
	});
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Long' });

	// JSON-number values also become BigInt (exact only within the safe integer range);
	// a non-integral value is not a valid Long and is treated as an absent boundary.
	expect(
		extractRange(
			{
				low: { value: 3, code: '1', system: 'http://unitsofmeasure.org' },
				high: { value: 4.5, code: '1', system: 'http://unitsofmeasure.org' },
			},
			[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Long>' }]
		)
	).toStrictEqual({ lowClosed: true, low: 3n, highClosed: false, high: null });
});

// Intervals in the part-based representation (issue #85): the point type is derived from
// the wire so open boundaries can be normalized with the right step.

function extractIntervalParts(parts: any[], extension?: any[]): any {
	return extractor!.extract({
		resourceType: 'Parameters',
		parameter: [
			{
				name: 'return',
				...(extension === undefined ? {} : { extension: extension }),
				part: parts,
			},
		],
	});
}

test('part-form integer interval derives the Integer point type', () => {
	const result = extractIntervalParts([
		{ name: 'low', valueInteger: 1 },
		{ name: 'lowClosed', valueBoolean: true },
		{ name: 'high', valueInteger: 4 },
		{ name: 'highClosed', valueBoolean: false },
	]);

	expect(result).toStrictEqual({ low: 1, lowClosed: true, high: 4, highClosed: false });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Integer' });
});

test('part-form decimal interval derives the Decimal point type', () => {
	const result = extractIntervalParts([
		{ name: 'low', valueDecimal: 1.0 },
		{ name: 'lowClosed', valueBoolean: true },
		{ name: 'high', valueDecimal: 4.0 },
		{ name: 'highClosed', valueBoolean: false },
	]);

	expect(result).toStrictEqual({ low: 1.0, lowClosed: true, high: 4.0, highClosed: false });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Decimal' });
});

test('part-form interval takes the point type from the cqlType extension when declared', () => {
	// String boundaries derive nothing on their own (a Long and a trailing-zero decimal are
	// both valueString), so the declared type is what identifies this as a Long interval.
	const result = extractIntervalParts(
		[
			{ name: 'low', valueString: '1' },
			{ name: 'lowClosed', valueBoolean: true },
			{ name: 'high', valueString: '4' },
			{ name: 'highClosed', valueBoolean: false },
		],
		[{ url: CQL_TYPE_URL, valueString: 'Interval<System.Long>' }]
	);

	expect(result).toStrictEqual({ low: '1', lowClosed: true, high: '4', highClosed: false });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Long' });
});

test('part-form uncertainty takes the point type from a scalar cqlType declaration', () => {
	const result = extractIntervalParts(
		[
			{ name: 'low', valueInteger: 18 },
			{ name: 'lowClosed', valueBoolean: true },
			{ name: 'high', valueInteger: 49 },
			{ name: 'highClosed', valueBoolean: true },
		],
		[{ url: CQL_TYPE_URL, valueString: 'System.Integer' }]
	);

	expect(result).toStrictEqual({ low: 18, lowClosed: true, high: 49, highClosed: true });
	expect(getIntervalMeta(result)).toStrictEqual({ pointType: 'Integer' });
});

test('part-form interval with mixed boundary element types derives nothing', () => {
	const result = extractIntervalParts([
		{ name: 'low', valueInteger: 1 },
		{ name: 'lowClosed', valueBoolean: true },
		{ name: 'high', valueDecimal: 4.5 },
		{ name: 'highClosed', valueBoolean: false },
	]);

	expect(result).toStrictEqual({ low: 1, lowClosed: true, high: 4.5, highClosed: false });
	expect(getIntervalMeta(result)).toBeUndefined();
});

test('part-form interval with string boundaries and no cqlType derives nothing', () => {
	const result = extractIntervalParts([
		{ name: 'low', valueString: '1' },
		{ name: 'lowClosed', valueBoolean: true },
		{ name: 'high', valueString: '4' },
		{ name: 'highClosed', valueBoolean: false },
	]);

	expect(getIntervalMeta(result)).toBeUndefined();
});
