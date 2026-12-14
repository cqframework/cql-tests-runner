/**
 * Successor / predecessor and domain limits for the CQL temporal literals the extractors
 * and CVL produce (`@2012-01-01`, `@2012-01-01T10:00:00.000+01:00`, `@T10:00`).
 *
 * FHIR Period has no open boundaries, so an engine represents an open, non-null boundary
 * by its successor (low) or predecessor (high) at the value's precision:
 * `Interval(@2012-01-01, @2012-12-31)` arrives as `start: 2012-01-02, end: 2012-12-30`.
 * Comparison needs the same step to equate the two forms.
 */

export type TemporalKind = 'Date' | 'DateTime' | 'Time';

interface TemporalValue {
	kind: TemporalKind;
	/** year, month, day, hour, minute, second, millisecond; unset components are 0 / 1. */
	parts: number[];
	/** Index into `parts` of the finest component present. */
	precision: number;
	/** Timezone offset of a DateTime, kept verbatim; '' when absent. */
	offset: string;
}

const DATE_OR_DATETIME =
	/^@(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(T(?:(\d{2})(?::(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const TIME = /^@T(\d{2})(?::(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;

const MS_PER = [0, 0, 0, 3_600_000, 60_000, 1_000, 1];

function parse(literal: string): TemporalValue | undefined {
	const time = TIME.exec(literal);
	if (time !== null) {
		const fields = time.slice(1, 5);
		return {
			kind: 'Time',
			parts: [2000, 1, 1, ...fields.map((f, i) => (f === undefined ? 0 : fractionOrInt(f, i === 3)))],
			precision: 2 + fields.filter(f => f !== undefined).length,
			offset: '',
		};
	}

	const match = DATE_OR_DATETIME.exec(literal);
	if (match === null) {
		return undefined;
	}
	const [, year, month, day, t, hour, minute, second, fraction, offset] = match;
	const fields = [year, month, day, hour, minute, second, fraction];
	const defaults = [0, 1, 1, 0, 0, 0, 0];
	return {
		kind: t === undefined ? 'Date' : 'DateTime',
		parts: fields.map((f, i) => (f === undefined ? defaults[i] : fractionOrInt(f, i === 6))),
		precision: fields.filter(f => f !== undefined).length - 1,
		offset: offset ?? '',
	};
}

/** A millisecond fraction is digits after the point (`.5` is 500 ms); anything else is an integer. */
function fractionOrInt(text: string, isFraction: boolean): number {
	return isFraction ? Number(text.padEnd(3, '0')) : Number(text);
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

function format(value: TemporalValue): string {
	const [year, month, day, hour, minute, second, ms] = value.parts;
	const time =
		(value.precision >= 3 ? pad(hour, 2) : '') +
		(value.precision >= 4 ? `:${pad(minute, 2)}` : '') +
		(value.precision >= 5 ? `:${pad(second, 2)}` : '') +
		(value.precision >= 6 ? `.${pad(ms, 3)}` : '');
	if (value.kind === 'Time') {
		return `@T${time}`;
	}
	const date =
		pad(year, 4) +
		(value.precision >= 1 ? `-${pad(month, 2)}` : '') +
		(value.precision >= 2 ? `-${pad(day, 2)}` : '');
	return value.kind === 'Date' ? `@${date}` : `@${date}T${time}${value.offset}`;
}

/**
 * The value one unit of its own precision later (`delta` 1) or earlier (`delta` -1), or
 * `undefined` when there is none: the literal is not temporal, or the step leaves the CQL
 * domain (years 1 to 9999, or past midnight for a Time).
 */
function shift(value: TemporalValue, delta: 1 | -1): TemporalValue | undefined {
	const [year, month, day, hour, minute, second, ms] = value.parts;
	const date = new Date(0);
	// setUTCFullYear, unlike Date.UTC, does not map years 0-99 onto 1900-1999.
	date.setUTCFullYear(year, month - 1, day);
	date.setUTCHours(hour, minute, second, ms);

	if (value.precision === 0) date.setUTCFullYear(date.getUTCFullYear() + delta);
	else if (value.precision === 1) date.setUTCMonth(date.getUTCMonth() + delta);
	else if (value.precision === 2) date.setUTCDate(date.getUTCDate() + delta);
	else date.setTime(date.getTime() + delta * MS_PER[value.precision]);

	const parts = [
		date.getUTCFullYear(),
		date.getUTCMonth() + 1,
		date.getUTCDate(),
		date.getUTCHours(),
		date.getUTCMinutes(),
		date.getUTCSeconds(),
		date.getUTCMilliseconds(),
	];
	if (parts[0] < 1 || parts[0] > 9999) return undefined;
	if (value.kind === 'Time' && (parts[0] !== year || parts[1] !== month || parts[2] !== day)) {
		return undefined;
	}
	return { ...value, parts };
}

/** The literal re-rendered in canonical form (milliseconds always three digits). */
function canonical(literal: string): string {
	const value = parse(literal);
	return value === undefined ? literal : format(value);
}

/**
 * An open boundary moved one unit of its own precision inwards (successor for a low boundary,
 * predecessor for a high one), or `undefined` when it is not a temporal literal or the step
 * leaves the CQL domain.
 */
export function stepTemporalBoundaryInwards(
	openBoundary: string,
	side: 'low' | 'high'
): string | undefined {
	const open = parse(openBoundary);
	const moved = open === undefined ? undefined : shift(open, side === 'low' ? 1 : -1);
	return moved === undefined ? undefined : format(moved);
}

/**
 * Whether two temporal boundaries are the same point when exactly one of them is open:
 * the open one is moved one unit of its precision inwards (successor for a low boundary,
 * predecessor for a high one) and must then equal the closed one. Returns `false` when
 * either is not a temporal literal.
 */
export function temporalBoundariesEqualAcrossClosure(
	openBoundary: string,
	closedBoundary: string,
	side: 'low' | 'high'
): boolean {
	const open = parse(openBoundary);
	const closed = parse(closedBoundary);
	if (open === undefined || closed === undefined || open.kind !== closed.kind) {
		return false;
	}
	const moved = shift(open, side === 'low' ? 1 : -1);
	return moved !== undefined && format(moved) === canonical(closedBoundary);
}

const MIN_PARTS = [1, 1, 1, 0, 0, 0, 0];
const MAX_PARTS = [9999, 12, 31, 23, 59, 59, 999];

/**
 * Whether a CQL temporal literal is the minimum or maximum value of its type at its own
 * precision: every component it has is at the limit. So `@9999-12-31T23:59:59.999`,
 * `@9999-12-31T23` and `@9999` are all DateTime or Date maximums, and `@T23:59` is the Time
 * maximum at minute precision. The precision is whatever the literal carries; for a FHIR
 * value that is set by its `time-precision` extension, which the extractors apply before
 * formatting, otherwise by the components FHIR requires (seconds, for a dateTime with a
 * time). Milliseconds are the three-digit value, so `.9` is 900 ms and not the maximum. The
 * placeholder date of a Time and the offset of a DateTime are ignored.
 */
export function isTemporalExtreme(literal: string, which: 'min' | 'max'): boolean {
	const value = parse(literal);
	if (value === undefined) {
		return false;
	}
	const limit = which === 'min' ? MIN_PARTS : MAX_PARTS;
	const first = value.kind === 'Time' ? 3 : 0;
	for (let i = first; i <= value.precision; i++) {
		if (value.parts[i] !== limit[i]) {
			return false;
		}
	}
	return true;
}
