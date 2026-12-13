/**
 * Shared helpers for numeric interval and uncertainty-range handling.
 *
 * Numeric intervals (Interval<Integer|Long|Decimal>) are mapped to FHIR Range with
 * unity-coded Quantity boundaries carrying a quantity-precision extension. The
 * same Range shape may serialize the uncertainty of a numeric scalar result. The
 * extractor records boundary precision and the CQL point type as metadata on the
 * extracted interval object so the comparison can equate open and closed boundary
 * forms. The metadata lives under a Symbol key and is non-enumerable, so it is
 * invisible to Object.keys-based structural comparison and JSON serialization.
 *
 * That invisibility cuts both ways: the metadata exists only on the live extracted
 * object. Any serialization boundary — JSON.stringify/parse round-trips,
 * structuredClone, persisting the actual to the results file and reading it back —
 * silently drops it, downgrading the interval to "untyped" (decimal-step) comparison.
 * Nothing enforces the ordering, so comparison MUST run on the object the extractor
 * returned, before any serialization. Keep this in mind when refactoring the
 * extraction→comparison call sites (e.g. the shared runner core proposed in #108).
 */

export const INTERVAL_META = Symbol.for('cql-tests-runner.intervalMeta');

export type IntervalPointType = 'Integer' | 'Long' | 'Decimal';

export interface IntervalMeta {
	pointType?: IntervalPointType;
	/** Decimal places declared via the quantity-precision extension on the low boundary. */
	lowPrecision?: number;
	/** Decimal places declared via the quantity-precision extension on the high boundary. */
	highPrecision?: number;
}

export function setIntervalMeta(interval: object, meta: IntervalMeta): void {
	Object.defineProperty(interval, INTERVAL_META, {
		value: meta,
		enumerable: false,
		writable: true,
		configurable: true,
	});
}

export function getIntervalMeta(interval: any): IntervalMeta | undefined {
	if (interval === null || typeof interval !== 'object') {
		return undefined;
	}
	return (interval as any)[INTERVAL_META];
}

export const CQL_TYPE_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-cqlType';

/**
 * The type string declared by the parameter's cqf-cqlType extension
 * (e.g. `Interval<System.Decimal>`), or `undefined` when the extension is absent or
 * malformed. Interpreting the string is left to the caller — different extractors
 * accept different type families.
 */
export function declaredCqlType(parameter: any): string | undefined {
	if (
		parameter === null ||
		typeof parameter !== 'object' ||
		!Array.isArray(parameter.extension)
	) {
		return undefined;
	}
	const extension = parameter.extension.find(
		(e: any) => e !== null && typeof e === 'object' && e.url === CQL_TYPE_URL
	);
	return extension !== undefined && typeof extension.valueString === 'string'
		? extension.valueString
		: undefined;
}

/*
 * How FHIR Period and Range boundaries map onto CQL interval boundaries.
 *
 * Both FHIR types are inclusive and cannot express an open boundary that has a value, so an
 * engine represents an open, non-null boundary by its successor (low) or predecessor (high);
 * comparison equates the two forms. A missing boundary carries its FHIR meaning:
 * - Range low / high, Period start: unknown, so an open null boundary
 * - Period end: the period continues indefinitely, so a closed null boundary
 * - Period end with a `data-absent-reason` of `unknown`: an open null boundary
 * A closed null boundary other than Period end is represented by the minimum (low) or
 * maximum (high) value of the point type, at the boundary's precision (time-precision for
 * Period boundaries, quantity-precision for Range boundaries). The extractors read such a
 * boundary back as a closed null. CQL treats the two as the same point, so the comparison
 * (results-utils) also equates a closed null with a closed limit in an expected value.
 */

export const DATA_ABSENT_REASON_URL = 'http://hl7.org/fhir/StructureDefinition/data-absent-reason';

/** Whether a FHIR element carries a `data-absent-reason` extension with code `unknown`. */
export function isAbsentUnknown(element: any): boolean {
	return (
		element !== null &&
		typeof element === 'object' &&
		Array.isArray(element.extension) &&
		element.extension.some(
			(e: any) =>
				e !== null &&
				typeof e === 'object' &&
				e.url === DATA_ABSENT_REASON_URL &&
				e.valueCode === 'unknown'
		)
	);
}

/** Minimum and maximum values of the CQL numeric types, as CQL literals. */
const NUMERIC_LIMITS: Record<IntervalPointType, { min: string; max: string }> = {
	Integer: { min: '-2147483648', max: '2147483647' },
	Long: { min: '-9223372036854775808', max: '9223372036854775807' },
	Decimal: { min: '-99999999999999999999.99999999', max: '99999999999999999999.99999999' },
};

/**
 * The minimum or maximum of a CQL numeric type as a literal. For Decimal it is taken at
 * `decimalPlaces` (0 to 8; 8 when not given): the Decimal maximum at precision 2 is
 * `99999999999999999999.99`.
 */
function numericLimit(pointType: IntervalPointType, which: 'min' | 'max', decimalPlaces?: number): string {
	const limit = NUMERIC_LIMITS[pointType][which];
	if (pointType !== 'Decimal' || decimalPlaces === undefined) {
		return limit;
	}
	const places = Math.max(0, Math.min(8, Math.trunc(decimalPlaces)));
	const point = limit.indexOf('.');
	return places === 0 ? limit.slice(0, point) : limit.slice(0, point + 1 + places);
}

/**
 * A decimal string in canonical form (no leading integer zeros, no trailing fraction zeros,
 * no sign on zero), so equal values compare equal as strings; `undefined` if not a decimal.
 */
function canonicalDecimal(text: string): string | undefined {
	const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
	if (match === null) return undefined;
	const [, sign, int, fraction] = match;
	const canonicalInt = int.replace(/^0+(?=\d)/, '');
	const canonicalFraction = (fraction ?? '').replace(/0+$/, '');
	const isZero = /^0$/.test(canonicalInt) && canonicalFraction === '';
	const body = canonicalFraction === '' ? canonicalInt : `${canonicalInt}.${canonicalFraction}`;
	return sign === '-' && !isZero ? `-${body}` : body;
}

/**
 * Whether a numeric boundary value (a number, a BigInt, or a numeric string) is the minimum
 * or maximum of its CQL numeric type, at `decimalPlaces` for a Decimal (see
 * `declaredDecimalPlaces`).
 *
 * A string is compared exactly, as a decimal. A JSON number was already rounded to a double
 * by the parser, so it is compared as a double: every Decimal limit rounds to ±1e20, so for a
 * JSON number the precision cannot be told apart, and a Long limit rounds to ±2^63. A BigInt
 * made from such a rounded number therefore also counts when it equals the limit as a double.
 */
export function isNumericExtreme(
	raw: any,
	pointType: IntervalPointType,
	which: 'min' | 'max',
	decimalPlaces?: number
): boolean {
	const limit = numericLimit(pointType, which, decimalPlaces);
	if (typeof raw === 'bigint') {
		return raw === BigInt(limit) || Number(raw) === Number(limit);
	}
	if (typeof raw === 'string') {
		const value = canonicalDecimal(raw);
		return value !== undefined && value === canonicalDecimal(limit);
	}
	return typeof raw === 'number' && raw === Number(limit);
}

const PRECISION_URL = 'http://hl7.org/fhir/StructureDefinition/quantity-precision';

function precisionExtension(extensions: any): number | undefined {
	if (!Array.isArray(extensions)) {
		return undefined;
	}
	const extension = extensions.find(
		(e: any) => e !== null && typeof e === 'object' && e.url === PRECISION_URL
	);
	return extension !== undefined && typeof extension.valueInteger === 'number'
		? extension.valueInteger
		: undefined;
}

/**
 * Decimal places declared for a Quantity boundary: the quantity-precision extension on the
 * Quantity itself (as in the FHIR-56226 example) or on Quantity.value as a primitive
 * extension, falling back to the digits of a string-encoded value.
 */
export function declaredDecimalPlaces(quantity: any): number | undefined {
	if (quantity === null || typeof quantity !== 'object') {
		return undefined;
	}
	const declared =
		precisionExtension(quantity.extension) ??
		precisionExtension(
			quantity._value !== null && typeof quantity._value === 'object'
				? quantity._value.extension
				: undefined
		);
	if (declared !== undefined) {
		return declared;
	}

	if (typeof quantity.value === 'string') {
		const separator = quantity.value.indexOf('.');
		if (separator >= 0) {
			return quantity.value.length - separator - 1;
		}
	}

	return undefined;
}

const NUMERIC_POINT_TYPE = /^(?:System\.)?(Integer|Long|Decimal)$/;
const NUMERIC_INTERVAL_TYPE = /^Interval<(?:System\.)?(Integer|Long|Decimal)>$/;
const LIST_TYPE = /^List<(.+)>$/;

/**
 * The point type named by a numeric CQL type string representing an interval or an
 * uncertainty range. Accepts numeric scalar and interval types, optionally wrapped in
 * one direct `List` and with an optional `System.` prefix. Nested lists are not numeric
 * range elements at this level.
 */
export function numericIntervalPointTypeOf(typeString: string): IntervalPointType | undefined {
	const listMatch = LIST_TYPE.exec(typeString);
	const elementType = listMatch === null ? typeString : listMatch[1];
	const match = NUMERIC_POINT_TYPE.exec(elementType) ?? NUMERIC_INTERVAL_TYPE.exec(elementType);
	return match === null ? undefined : (match[1] as IntervalPointType);
}

const INTERVAL_KEYS = ['lowClosed', 'low', 'highClosed', 'high'];

/**
 * True when a value has exactly the {lowClosed, low, highClosed, high} interval shape
 * produced by both the CVL parser and the interval extractors, with boolean closed
 * flags. The check is deliberately strict so that tuples which merely share some of
 * the field names keep comparing (and rendering) by plain value: a genuine four-key
 * tuple with boolean flags remains indistinguishable from an interval, but that
 * ambiguity is inherent — the CVL parser produces identical shapes for both.
 */
export function isIntervalShaped(value: any): boolean {
	return (
		value !== null &&
		typeof value === 'object' &&
		!Array.isArray(value) &&
		Object.keys(value).length === INTERVAL_KEYS.length &&
		INTERVAL_KEYS.every(key => Object.prototype.hasOwnProperty.call(value, key)) &&
		typeof value.lowClosed === 'boolean' &&
		typeof value.highClosed === 'boolean'
	);
}
