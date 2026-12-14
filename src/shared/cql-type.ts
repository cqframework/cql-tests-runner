/**
 * A parsed `cqf-cqlType` value, such as `System.Integer`, `List<Interval<System.Date>>` or
 * `Tuple { a System.Integer, b List<System.String> }`. `fields` is set for a Tuple, `args` for
 * any other generic type (List, Interval, Choice).
 *
 * A Tuple type is accepted in CQL's own syntax, with braces (`Tuple { a System.Integer }`, and
 * `Tuple{}` for the empty tuple), and in the angle-bracket form cql-execution sends
 * (`Tuple<a System.Integer>`). A CQL tuple type specifier has no colon between a field's name
 * and its type, so `Tuple{X:System.Integer}` is rejected with a {@link CqlTypeSyntaxError}.
 */
export type CqlType = {
	name: string;
	args: CqlType[];
	fields?: Map<string, CqlType>;
};

/**
 * A `cqf-cqlType` that is not a CQL type specifier, where the server has plainly attempted one:
 * a colon after a tuple field's name, as in `Tuple{X:System.Integer}`. It is thrown, not
 * treated as unreadable, so the test errors with this message instead of quietly falling back
 * to the expected-output hint.
 */
export class CqlTypeSyntaxError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CqlTypeSyntaxError';
	}
}

/**
 * Parses a `cqf-cqlType` string. Returns `undefined` for anything it doesn't recognise, so
 * a caller treats an unreadable type the same as an undeclared one, and throws a
 * {@link CqlTypeSyntaxError} for a tuple field written with a colon.
 */
export function parseCqlType(text: string): CqlType | undefined {
	let position = 0;

	const skipSpaces = () => {
		while (position < text.length && text[position] === ' ') position++;
	};
	const identifier = (): string | undefined => {
		const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(position));
		if (match === null) return undefined;
		position += match[0].length;
		return match[0];
	};
	const expect = (character: string): boolean => {
		skipSpaces();
		if (text[position] !== character) return false;
		position++;
		return true;
	};

	const parseType = (): CqlType | undefined => {
		skipSpaces();
		const name = identifier();
		if (name === undefined) return undefined;
		skipSpaces();
		if (name === 'Tuple' && (text[position] === '{' || text[position] === '<')) {
			const close = text[position] === '{' ? '}' : '>';
			position++;
			const fields = new Map<string, CqlType>();
			// `Tuple{}` is the empty tuple; the angle-bracket form always has a field.
			if (close === '}' && expect('}')) {
				return { name: name, args: [], fields: fields };
			}
			do {
				skipSpaces();
				const field = identifier();
				if (field === undefined) return undefined;
				if (expect(':')) {
					throw new CqlTypeSyntaxError(
						`cqf-cqlType '${text}' is not a CQL type specifier: a tuple element is ` +
							`written '${field} <type>', without a colon after '${field}'`
					);
				}
				const type = parseType();
				if (type === undefined) return undefined;
				fields.set(field, type);
			} while (expect(','));
			return expect(close) ? { name: name, args: [], fields: fields } : undefined;
		}
		if (text[position] !== '<') return { name: name, args: [] };
		position++;

		const args: CqlType[] = [];
		do {
			const arg = parseType();
			if (arg === undefined) return undefined;
			args.push(arg);
		} while (expect(','));
		return expect('>') ? { name: name, args: args } : undefined;
	};

	const type = parseType();
	skipSpaces();
	return type !== undefined && position === text.length ? type : undefined;
}

/** The element type of a `List<T>`, or `undefined` when `type` isn't a List. */
export function listElementType(type: CqlType | undefined): CqlType | undefined {
	return type?.name === 'List' && type.args.length === 1 ? type.args[0] : undefined;
}
