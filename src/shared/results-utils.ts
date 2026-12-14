import {
	getIntervalMeta,
	setIntervalMeta,
	isIntervalShaped,
	isNumericExtreme,
	type IntervalMeta,
	type IntervalPointType,
} from './interval-utils.js';
import { dateTimeLiteralsEqual } from './datetime-comparison.js';
import {
	isTemporalExtreme,
	stepTemporalBoundaryInwards,
	temporalBoundariesEqualAcrossClosure,
} from './temporal-utils.js';

/** Context a comparison needs beyond the two values. */
export interface ComparisonOptions {
	/**
	 * The timezone offset, in minutes east of UTC, the evaluation actually ran at. A DateTime written
	 * without an offset is read at this offset. When undefined, such a DateTime only equals another
	 * without an offset.
	 */
	evaluationOffsetMinutes?: number;
}

/** Numeric tolerance for scalar comparison (interval boundaries use half their step). */
const EPSILON = 0.00000001;

/** CQL decimal successor/predecessor step (10^-8). */
const DECIMAL_STEP = 0.00000001;

/**
 * Compares an expected CQL Long (parsed to a BigInt by cvl) against the actual value.
 * FHIR R4 has no integer64 type, so a Long result is returned as valueString and the
 * extracted actual is a string.
 */
function longEquals(expected: bigint, actual: any): boolean {
	if (typeof actual === 'bigint') {
		return expected === actual;
	}
	if (typeof actual === 'string') {
		// BigInt('') is 0n and BigInt trims whitespace, so require an integer literal.
		if (!/^[+-]?\d+$/.test(actual)) {
			return false;
		}
		return BigInt(actual) === expected;
	}
	return false;
}

/**
 * Compares two results for equality, handling nested objects and numbers.
 *
 * Normalization handles representation differences that are not semantically
 * meaningful for CQL comparison:
 * - CVL can represent singleton Concept.codes as a single Code object while
 *   the extractor can preserve codes as Code[].
 * - Extracted runtime objects can include optional properties with undefined
 *   values, such as system/version/display. Those should not make an object
 *   unequal to the same object with those properties omitted.
 */
export function resultsEqual(expected: any, actual: any, options: ComparisonOptions = {}): boolean {
	return resultsEqualNormalized(
		normalizeForComparison(expected),
		normalizeForComparison(actual),
		options
	);
}

function normalizeForComparison(value: any): any {
	if (Array.isArray(value)) {
		return value.map(normalizeForComparison);
	}

	if (value && typeof value === 'object') {
		const normalized: any = {};

		for (const [key, child] of Object.entries(value)) {
			// Ignore optional fields that are present only as undefined on runtime
			// objects. Object.keys includes these fields, causing false mismatches
			// against expected values where the fields are absent.
			if (child === undefined) {
				continue;
			}

			if (key === 'codes' && Array.isArray(child) && child.length === 1) {
				normalized[key] = normalizeForComparison(child[0]);
			} else {
				normalized[key] = normalizeForComparison(child);
			}
		}

		// The interval metadata the extractors record (FHIR-56226 point type and
		// quantity-precision) lives under a non-enumerable Symbol key, so Object.entries
		// above does not copy it onto the rebuilt object. Carry it across explicitly:
		// intervalsEqual needs it to choose the boundary step, and without it every
		// interval falls back to the decimal step. This only forwards what the wire
		// already declared — nothing is inferred, so it cannot create a false match.
		const meta = getIntervalMeta(value);
		if (meta !== undefined) {
			setIntervalMeta(normalized, meta);
		}

		return normalized;
	}

	return value;
}

function resultsEqualNormalized(expected: any, actual: any, options: ComparisonOptions): boolean {
	if (expected === undefined && actual === undefined) {
		return true;
	}

	if (expected === null && actual === null) {
		return true;
	}

	// Only a number can equal a number: subtraction would coerce `null`, `true`, `"2"`, `[2]`
	// and `""` to numbers, so `0` would match `null` and `2` would match `[2]`.
	if (typeof expected === 'number') {
		return typeof actual === 'number' && Math.abs(actual - expected) < EPSILON;
	}

	if (typeof expected === 'bigint') {
		return longEquals(expected, actual);
	}

	if (expected === actual) {
		return true;
	}

	// DateTimes are equal as values: the same precision, offset and wall-clock time, reading an
	// offset-less one at the evaluation offset (`Z` and `+00:00`, or `@…T10:20:30` evaluated at
	// -06:00 and `…-06:00`). The same instant at different offsets is not equal.
	if (typeof expected === 'string' && typeof actual === 'string') {
		const sameDateTime = dateTimeLiteralsEqual(
			expected,
			actual,
			options.evaluationOffsetMinutes
		);
		if (sameDateTime !== undefined) {
			return sameDateTime;
		}
	}

	if (
		typeof expected !== 'object' ||
		expected === null ||
		typeof actual !== 'object' ||
		actual === null
	) {
		return false;
	}

	if (isIntervalShaped(expected) && isIntervalShaped(actual)) {
		return intervalsEqual(expected, actual, options);
	}

	const expectedKeys = Object.keys(expected);
	const actualKeys = Object.keys(actual);

	if (expectedKeys.length !== actualKeys.length) return false;

	for (const key of expectedKeys) {
		if (
			!actualKeys.includes(key) ||
			!resultsEqualNormalized(expected[key], actual[key], options)
		) {
			return false;
		}
	}

	return true;
}

/**
 * Compares two {lowClosed, low, highClosed, high} intervals, equating open and closed
 * forms of the same interval (FHIR-56226 / issue #85).
 *
 * FHIR `Range` and `Period` cannot express an open boundary that has a value, so an engine
 * reports `Interval[1.0, 1.4)` as the closed `[1.0, 1.3]` plus a `quantity-precision` extension
 * (precision 1), and `Interval[@2012-01-01, @2012-12-31)` as `[@2012-01-01, @2012-12-30]`. Expected
 * values parsed from the test suite may use either form. Both sides are therefore
 * normalized to closed boundaries by moving an open boundary one step inwards, and the
 * closed flags are consumed by that normalization rather than compared directly.
 *
 * Temporal boundaries (Date, DateTime and Time literals) are equated across open and closed
 * by stepping the open one a unit of its own precision inwards. Other non-numeric boundaries
 * fall back to the structural comparison: closed flags must match and the values must be
 * `resultsEqual`.
 */
export function intervalsEqual(
	expected: any,
	actual: any,
	options: ComparisonOptions = {}
): boolean {
	const meta = getIntervalMeta(actual);

	return (
		boundariesEqual(
			expected.low,
			expected.lowClosed === true,
			actual.low,
			actual.lowClosed === true,
			'low',
			stepFor('low', meta),
			meta?.pointType,
			options
		) &&
		boundariesEqual(
			expected.high,
			expected.highClosed === true,
			actual.high,
			actual.highClosed === true,
			'high',
			stepFor('high', meta),
			meta?.pointType,
			options
		)
	);
}

/**
 * Distance between adjacent points of the interval's point type, used to convert an open
 * boundary to its closed equivalent.
 *
 * The integer step requires a point type recorded by an extractor — declared by the
 * `cqf-cqlType` extension on a Range, or derived from the FHIR element type of the
 * boundary parts in the part-based form. Inferring it from integral-looking boundary
 * values was implemented and then rejected in review: 1 and 1.0 are the same JS number,
 * so such a heuristic accepts both the integer-step and the decimal-step answer for the
 * same untyped expected interval.
 */
function stepFor(side: 'low' | 'high', meta: IntervalMeta | undefined): number {
	// Integer and Long points are one apart by definition; a precision extension cannot
	// change that (a valid precision of 0 would yield the same step anyway).
	if (meta?.pointType === 'Integer' || meta?.pointType === 'Long') {
		return 1;
	}

	// Only a non-negative integer is a meaningful decimal-place count; anything else is
	// ignored rather than producing a step greater than 1 or a fractional power of ten.
	const precision = side === 'low' ? meta?.lowPrecision : meta?.highPrecision;
	if (typeof precision === 'number' && Number.isInteger(precision) && precision >= 0) {
		return Math.pow(10, -precision);
	}

	// Decimal points (declared or assumed) are 10^-8 apart. Quantity boundaries land here
	// too: a CQL Quantity value is always a Decimal, so the predecessor of 2 'ml' is
	// 1.99999999 'ml', however integral the values look.
	return DECIMAL_STEP;
}

/**
 * The numeric value of a boundary: the boundary itself for numbers/BigInts, `.value` for
 * quantity boundaries, `null` for absent boundaries, `undefined` when not numeric at all.
 */
function numericValueOf(boundary: any): number | bigint | null | undefined {
	if (boundary === null || boundary === undefined) return null;
	if (typeof boundary === 'number' || typeof boundary === 'bigint') return boundary;

	if (isQuantityBoundary(boundary)) {
		const value = boundary.value;
		if (value === null || value === undefined) return null;
		if (typeof value === 'number' || typeof value === 'bigint') return value;
	}

	return undefined;
}

function isQuantityBoundary(boundary: any): boolean {
	return (
		boundary !== null &&
		typeof boundary === 'object' &&
		!Array.isArray(boundary) &&
		Object.prototype.hasOwnProperty.call(boundary, 'value')
	);
}

function boundariesEqual(
	expectedBoundary: any,
	expectedClosed: boolean,
	actualBoundary: any,
	actualClosed: boolean,
	side: 'low' | 'high',
	step: number,
	pointType: IntervalPointType | undefined,
	options: ComparisonOptions
): boolean {
	// A closed null boundary is the minimum (low) or maximum (high) of the point type, which
	// is how an engine has to send it in a Range, or a Period start. Equate the two forms.
	const expectedIsNull = expectedBoundary === null || expectedBoundary === undefined;
	const actualIsNull = actualBoundary === null || actualBoundary === undefined;
	if (expectedIsNull !== actualIsNull) {
		const other = expectedIsNull ? actualBoundary : expectedBoundary;
		return expectedClosed && actualClosed && isDomainLimit(other, side, pointType);
	}

	const expectedValue = numericValueOf(expectedBoundary);
	const actualValue = numericValueOf(actualBoundary);

	if (expectedValue === null && actualValue === null) {
		// A missing boundary carries no value to normalize, so the flags matter directly.
		return expectedClosed === actualClosed;
	}
	if (expectedValue === null || actualValue === null) {
		return false;
	}

	// Non-numeric boundaries (date/time strings, coded values, ...) keep the pre-existing
	// structural comparison; predecessor/successor logic for those is out of scope.
	if (expectedValue === undefined || actualValue === undefined) {
		// An open temporal boundary arrives from a FHIR Period as its closed successor or
		// predecessor, so with exactly one side open, step that side inwards and compare.
		if (
			expectedClosed !== actualClosed &&
			typeof expectedBoundary === 'string' &&
			typeof actualBoundary === 'string'
		) {
			const [open, closed] = expectedClosed
				? [actualBoundary, expectedBoundary]
				: [expectedBoundary, actualBoundary];
			if (temporalBoundariesEqualAcrossClosure(open, closed, side)) {
				return true;
			}
			// A DateTime boundary is compared as resultsEqual compares DateTimes: as a value,
			// reading a side without an offset at the evaluation offset.
			const moved = stepTemporalBoundaryInwards(open, side);
			return (
				moved !== undefined &&
				dateTimeLiteralsEqual(moved, closed, options.evaluationOffsetMinutes) === true
			);
		}
		return (
			expectedClosed === actualClosed &&
			resultsEqual(expectedBoundary, actualBoundary, options)
		);
	}

	const expectedIsQuantity = isQuantityBoundary(expectedBoundary);
	const actualIsQuantity = isQuantityBoundary(actualBoundary);
	if (expectedIsQuantity !== actualIsQuantity) return false;

	if (expectedIsQuantity) {
		if (!unitsEqual(expectedBoundary.unit, actualBoundary.unit)) return false;

		// Everything on the quantity other than the numeric value must match structurally.
		const expectedKeys = Object.keys(expectedBoundary);
		const actualKeys = Object.keys(actualBoundary);
		if (expectedKeys.length !== actualKeys.length) return false;
		for (const key of expectedKeys) {
			if (key === 'value' || key === 'unit') continue;
			if (
				!actualKeys.includes(key) ||
				!resultsEqual(expectedBoundary[key], actualBoundary[key], options)
			) {
				return false;
			}
		}
	}

	const normalizedExpected = closeBoundary(expectedValue, expectedClosed, side, step);
	const normalizedActual = closeBoundary(actualValue, actualClosed, side, step);

	// At extreme magnitudes the step underflows the float's resolution and closing an
	// open boundary changes nothing (1e9 - 1e-8 === 1e9). If exactly one side was open,
	// the intervals still differ by one point — the value just can't express it — so
	// they are different by rule, not equal by rounding.
	if (expectedClosed !== actualClosed) {
		const openMoved = expectedClosed
			? normalizedActual !== actualValue
			: normalizedExpected !== expectedValue;
		if (!openMoved) {
			return false;
		}
	}

	// The tolerance must sit well below the step, otherwise two values a full step apart
	// can compare equal purely through float rounding of the subtraction. Half a step is
	// also the semantic rule: values closer than that are the same point at the effective
	// precision, values a full step apart are adjacent points and therefore different.
	return scalarsEqual(normalizedExpected, normalizedActual, step / 2);
}

/**
 * Whether a boundary is the minimum (low side) or maximum (high side) of its CQL type, at its
 * own precision. The extractors already turn such a boundary in a result into a closed null;
 * this catches an expected value that spells the limit out. The point type comes from the Range's declared cqf-cqlType when the extractor recorded one;
 * otherwise it is taken from the boundary: a temporal literal's own kind, Decimal for a
 * quantity, Long for a BigInt, and Integer or Decimal for a number by whether it is integral.
 */
function isDomainLimit(boundary: any, side: 'low' | 'high', pointType?: IntervalPointType): boolean {
	const which = side === 'low' ? 'min' : 'max';
	if (typeof boundary === 'string') {
		return isTemporalExtreme(boundary, which);
	}
	if (isQuantityBoundary(boundary)) {
		return isNumericExtreme(boundary.value, 'Decimal', which);
	}
	if (typeof boundary === 'bigint') {
		return isNumericExtreme(boundary, pointType ?? 'Long', which);
	}
	if (typeof boundary === 'number') {
		const type = pointType ?? (Number.isInteger(boundary) ? 'Integer' : 'Decimal');
		return isNumericExtreme(boundary, type, which);
	}
	return false;
}

function unitsEqual(expectedUnit: any, actualUnit: any): boolean {
	const expected = expectedUnit === undefined ? null : expectedUnit;
	const actual = actualUnit === undefined ? null : actualUnit;
	return expected === actual;
}

/** Converts an open boundary to its closed equivalent by moving it one step inwards. */
function closeBoundary(
	value: number | bigint,
	closed: boolean,
	side: 'low' | 'high',
	step: number
): number | bigint {
	if (closed) return value;

	if (typeof value === 'bigint') {
		if (Number.isInteger(step)) {
			const bigStep = BigInt(step);
			return side === 'high' ? value - bigStep : value + bigStep;
		}
		const asNumber = Number(value);
		return side === 'high' ? asNumber - step : asNumber + step;
	}

	return side === 'high' ? value - step : value + step;
}

function scalarsEqual(
	expected: number | bigint,
	actual: number | bigint,
	tolerance: number
): boolean {
	if (typeof expected === 'bigint' && typeof actual === 'bigint') {
		if (isSafeBigInt(expected) && isSafeBigInt(actual)) {
			return Math.abs(Number(expected) - Number(actual)) < tolerance;
		}
		return expected === actual;
	}

	if (typeof expected === 'bigint' || typeof actual === 'bigint') {
		const big = (typeof expected === 'bigint' ? expected : actual) as bigint;
		const other = (typeof expected === 'bigint' ? actual : expected) as number;

		if (isSafeBigInt(big)) {
			return Math.abs(Number(big) - other) < tolerance;
		}

		// Outside the safe integer range only an exact integral comparison is meaningful.
		return Number.isInteger(other) && BigInt(other) === big;
	}

	return Math.abs(expected - actual) < tolerance;
}

function isSafeBigInt(value: bigint): boolean {
	return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(-Number.MAX_SAFE_INTEGER);
}
