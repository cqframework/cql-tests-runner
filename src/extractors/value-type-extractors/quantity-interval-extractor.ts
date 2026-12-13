import { BaseExtractor } from '../base-extractor.js';
import { declaredDecimalPlaces, isNumericExtreme } from '../../shared/interval-utils.js';

/** A string that is present and non-empty, or `undefined`. */
function nonEmptyString(value: any): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * A Range boundary as the CQL Quantity shape CVL produces: `{value, unit}`, or `null` when
 * the boundary has no value (absent, not an object, or `value` missing or null).
 *
 * The unit is taken from `Quantity.code`, the coded and comparable form. It falls back to
 * `Quantity.unit` when `code` is missing or empty, so a dimensioned boundary is not silently
 * reduced to a unitless one.
 */
function boundaryQuantity(value: any): { value: any; unit: any } | null {
	if (value === null || typeof value !== 'object' || value.value === null || value.value === undefined) {
		return null;
	}
	const unit = nonEmptyString(value.code) ?? nonEmptyString(value.unit) ?? null;
	return { value: value.value, unit: unit };
}

/**
 * Extracts a `valueRange` as an `Interval<Quantity>`. This is the fallback for any Range that
 * NumericIntervalExtractor did not claim: per the IG a result carrying no `cqf-cqlType` is read as
 * the FHIR type, and the CQL type mapped to `FHIR.Range` with quantity boundaries is
 * `Interval<Quantity>`.
 */
export class QuantityIntervalExtractor extends BaseExtractor {
	protected _process(parameter: any): any {
		if (!parameter.hasOwnProperty('valueRange')) {
			return undefined;
		}

		const range = parameter.valueRange;
		if (range === null || typeof range !== 'object') {
			return undefined;
		}

		const low = boundaryQuantity(range.low);
		const high = boundaryQuantity(range.high);

		// See interval-utils for the boundary mapping. A boundary with no value is unknown (open
		// null). A boundary at the Decimal minimum (low) or maximum (high), at its declared
		// precision and whatever its unit, is a closed null.
		const lowIsLimit =
			low !== null && isNumericExtreme(low.value, 'Decimal', 'min', declaredDecimalPlaces(range.low));
		const highIsLimit =
			high !== null && isNumericExtreme(high.value, 'Decimal', 'max', declaredDecimalPlaces(range.high));
		return {
			lowClosed: low !== null,
			low: lowIsLimit ? null : low,
			highClosed: high !== null,
			high: highIsLimit ? null : high,
		};
	}
}
