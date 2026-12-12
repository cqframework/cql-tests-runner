import { BaseExtractor } from '../base-extractor.js';
import { boundaryIsClosed } from '../../shared/interval-utils.js';

/** A string that is present and non-empty, or `undefined`. */
function nonEmptyString(value: any): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * A Range boundary as the CQL Quantity shape CVL produces: `{value, unit}`, or `null` when
 * the boundary has no value (absent, not an object, or `value` missing or null). A boundary
 * with no value may still carry a cqf-isOpen extension, which the caller reads separately.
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

		return {
			// A Range boundary with no value is unknown (open); cqf-isOpen on low / high overrides.
			lowClosed: boundaryIsClosed(range.low, low !== null, false),
			low: low,
			highClosed: boundaryIsClosed(range.high, high !== null, false),
			high: high,
		};
	}
}
