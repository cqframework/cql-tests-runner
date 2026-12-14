import { BaseExtractor } from '../base-extractor.js';
import {
	declaredCqlType,
	declaredDecimalPlaces,
	isNumericExtreme,
	numericIntervalPointTypeOf,
	setIntervalMeta,
} from '../../shared/interval-utils.js';
import type { IntervalMeta, IntervalPointType } from '../../shared/interval-utils.js';

const INTEGER_LITERAL = /^[+-]?\d+$/;

function boundaryValue(quantity: any, pointType: IntervalPointType): number | bigint | null {
	if (quantity === null || typeof quantity !== 'object' || !quantity.hasOwnProperty('value')) {
		return null;
	}

	// Long boundaries are extracted as BigInt to match the CVL-parsed expected values:
	// Number() would round above 2^53. Exactness beyond that requires the engine to send
	// the value as a JSON string — a bare JSON number has already been rounded by the
	// JSON parser before it reaches this extractor.
	if (pointType === 'Long') {
		if (typeof quantity.value === 'string' && INTEGER_LITERAL.test(quantity.value)) {
			return BigInt(quantity.value);
		}
		const value = typeof quantity.value === 'string' ? Number(quantity.value) : quantity.value;
		return typeof value === 'number' && Number.isInteger(value) ? BigInt(value) : null;
	}

	const value = typeof quantity.value === 'string' ? Number(quantity.value) : quantity.value;
	// A value that is missing or not numeric makes the boundary unusable; treat it as
	// absent so the closed flag stays consistent and no NaN/undefined reaches comparison.
	return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

/**
 * Extracts a `valueRange` that represents a numeric CQL interval (FHIR-56226) or a
 * numeric uncertainty range into the plain-number shape CVL produces:
 * `{lowClosed, low, highClosed, high}`.
 *
 * Detection is strict: the parameter (or the Range) must carry a `cqf-cqlType` extension naming
 * a numeric scalar or interval type, optionally wrapped in one `List` (the `System.`
 * prefix is optional). A scalar type paired with a Range is an uncertainty result; a
 * list wrapper declares parameter cardinality, and each `valueRange` still represents
 * one element. Any other `valueRange` — including one whose boundaries are unity
 * quantities (`code: "1"`, UCUM) but which declares no cqlType — is left to
 * `QuantityIntervalExtractor`. FHIR-56226 only defines the forward mapping, and unity
 * coding alone is ambiguous with a dimensionless `Interval<Quantity>`.
 */
export class NumericIntervalExtractor extends BaseExtractor {
	protected _process(parameter: any): any {
		if (!parameter.hasOwnProperty('valueRange')) {
			return undefined;
		}

		const range = parameter.valueRange;
		if (range === null || typeof range !== 'object') {
			return undefined;
		}

		// The cqlType extension is required and authoritative: without a numeric scalar or
		// interval type this range is not ours, whatever its boundaries look like. It is
		// read from the parameter, as in the Using CQL with FHIR examples, or else from the
		// Range itself: an engine's FHIR type converter returns only the value, so that is
		// where it can mark one (as the Java engine marks R4 Long strings).
		const declaredType = declaredCqlType(parameter) ?? declaredCqlType(range);
		const pointType =
			declaredType !== undefined ? numericIntervalPointTypeOf(declaredType) : undefined;
		if (pointType === undefined) {
			return undefined;
		}

		const lowQuantity = range.hasOwnProperty('low') ? range.low : undefined;
		const highQuantity = range.hasOwnProperty('high') ? range.high : undefined;

		let low = lowQuantity !== undefined ? boundaryValue(lowQuantity, pointType) : null;
		let high = highQuantity !== undefined ? boundaryValue(highQuantity, pointType) : null;

		// See interval-utils for the boundary mapping. A boundary with no value is unknown (open
		// null). A boundary at the minimum (low) or maximum (high) of the point type, at its
		// declared precision, is a closed null.
		const lowClosed = low !== null;
		const highClosed = high !== null;
		const lowPlaces = declaredDecimalPlaces(lowQuantity);
		const highPlaces = declaredDecimalPlaces(highQuantity);
		if (low !== null && isNumericExtreme(lowQuantity.value, pointType, 'min', lowPlaces)) low = null;
		if (high !== null && isNumericExtreme(highQuantity.value, pointType, 'max', highPlaces)) high = null;

		const result = {
			lowClosed: lowClosed,
			low: low,
			highClosed: highClosed,
			high: high,
		};

		const meta: IntervalMeta = { pointType: pointType };
		const lowPrecision = low !== null ? lowPlaces : undefined;
		if (lowPrecision !== undefined) {
			meta.lowPrecision = lowPrecision;
		}
		const highPrecision = high !== null ? highPlaces : undefined;
		if (highPrecision !== undefined) {
			meta.highPrecision = highPrecision;
		}
		setIntervalMeta(result, meta);

		return result;
	}
}
