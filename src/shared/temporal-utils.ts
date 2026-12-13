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

/** The kind of a CQL temporal literal, or `undefined` when the string is not one. */
export function temporalKind(literal: string): TemporalKind | undefined {
	return parse(literal)?.kind;
}

/** The literal re-rendered in canonical form (milliseconds always three digits). */
function canonical(literal: string): string {
	const value = parse(literal);
	return value === undefined ? literal : format(value);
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

const SECONDS = (s: string) => `${s}(?:\\.\\d{1,3})?`;
const OFFSET = '(?:Z|[+-]\\d{2}:\\d{2})?';
const EXTREMES: Record<TemporalKind, Record<'min' | 'max', RegExp>> = {
	Date: { min: /^@0001-01-01$/, max: /^@9999-12-31$/ },
	DateTime: {
		min: new RegExp(`^@0001-01-01T${SECONDS('00:00:00')}${OFFSET}$`),
		max: new RegExp(`^@9999-12-31T${SECONDS('23:59:59')}${OFFSET}$`),
	},
	Time: {
		min: new RegExp(`^@T${SECONDS('00:00:00')}$`),
		max: new RegExp(`^@T${SECONDS('23:59:59')}$`),
	},
};

/**
 * Whether a formatted boundary is the minimum or maximum value of its CQL type: `@0001-01-01`
 * / `@9999-12-31` for Date, the same days at `00:00:00.000` / `23:59:59.999` for DateTime
 * (any offset), and `@T00:00:00.000` / `@T23:59:59.999` for Time. Milliseconds may be omitted,
 * since FHIR does not require them, but the fraction present must be all zeros (minimum) or
 * all nines (maximum).
 */
export function isTemporalExtreme(literal: string, kind: TemporalKind, which: 'min' | 'max'): boolean {
	if (!EXTREMES[kind][which].test(literal)) {
		return false;
	}
	const fraction = /\.(\d{1,3})/.exec(literal.slice(literal.indexOf('T')));
	return fraction === null || /^(0+|9+)$/.test(fraction[1]) && (which === 'min') === fraction[1].startsWith('0');
}
