import { BaseExtractor } from '../base-extractor.js';
import { declaredCqlType, isAbsentUnknown } from '../../shared/interval-utils.js';
import { isTemporalExtreme } from '../../shared/temporal-utils.js';
import {
	applyDeclaredHasOffset,
	applyDeclaredTimePrecision,
	format_date,
	format_datetime,
	format_time,
} from './value-type-extractor-utils.js';

const TEMPORAL_INTERVAL_TYPE = /^Interval<(?:System\.)?(Date|DateTime|Time)>$/;
const LIST_TYPE = /^List<(.+)>$/;

/**
 * The point type declared by the parameter's cqf-cqlType extension, when it names a
 * temporal interval or a list of temporal intervals (the `System.` prefix is optional).
 * Only one direct `List` wrapper is unwrapped; nested lists are not interval elements at
 * this level. FHIR Period boundaries are always dateTimes — a time interval arrives
 * anchored to a placeholder date, and a date interval may pick up a time part — so only
 * the extension identifies the real point type.
 */
function declaredPointType(parameter: any): 'Date' | 'DateTime' | 'Time' | undefined {
	const typeString = declaredCqlType(parameter);
	if (typeString === undefined) {
		return undefined;
	}
	const listMatch = LIST_TYPE.exec(typeString);
	const intervalType = listMatch === null ? typeString : listMatch[1];
	const match = TEMPORAL_INTERVAL_TYPE.exec(intervalType);
	return match === null ? undefined : (match[1] as 'Date' | 'DateTime' | 'Time');
}

const BOUNDARY_FORMATS = {
	Date: format_date,
	DateTime: format_datetime,
	Time: format_time,
};

export class DateTimeIntervalExtractor extends BaseExtractor {
	protected _process(parameter: any): any {
		if (!parameter.hasOwnProperty('valuePeriod')) {
			return undefined;
		}

		const period = parameter.valuePeriod;
		if (period === null || typeof period !== 'object') {
			return undefined;
		}

		// With no cqf-cqlType the point type cannot be recovered: a Period boundary of
		// `2012-01-01T00:00:00-07:00` is indistinguishable from a DateTime interval that starts at
		// midnight. The IG requires the extension on every CQL-valued result and says a value
		// without it is the FHIR type, so an undeclared Period is read as Interval<DateTime>.
		// The extension is read from the parameter only. Its context of use is ParameterDefinition,
		// Parameters.parameter, Parameters.parameter.part and Extension, so one on the Period
		// itself is not conformant and is ignored.
		const format = BOUNDARY_FORMATS[declaredPointType(parameter) ?? 'DateTime'];

		// Period boundaries are FHIR dateTimes, so a boundary coarser than seconds arrives
		// zero-padded with its real precision on the `_start`/`_end` companion element.
		// A boundary that is present but null (`start: null`) has no value, the same as an absent one.
		// A boundary marked `time-hasOffset: false` carries an offset only because FHIR requires one.
		const boundary = (value: string, element: any) =>
			format(applyDeclaredHasOffset(applyDeclaredTimePrecision(value, element), element));
		const low = typeof period.start === 'string' ? boundary(period.start, period._start) : null;
		const high = typeof period.end === 'string' ? boundary(period.end, period._end) : null;

		// See interval-utils for the boundary mapping. A missing start is unknown (open null). A
		// missing end continues indefinitely (closed null) unless `_end` carries data-absent-reason
		// `unknown` (open null). A boundary at the minimum (start) or maximum (end) of the point
		// type, at its precision after time-precision is applied, is a closed null.
		return {
			lowClosed: low !== null,
			low: low !== null && isTemporalExtreme(low, 'min') ? null : low,
			highClosed: !(high === null && isAbsentUnknown(period._end)),
			high: high !== null && isTemporalExtreme(high, 'max') ? null : high,
		};
	}
}
