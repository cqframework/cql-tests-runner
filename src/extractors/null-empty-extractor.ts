import { BaseExtractor } from './base-extractor.js';
import { declaredCqlType } from '../shared/interval-utils.js';

/** A CQL null result: the IG requires this on the value element with a code of `unknown`. */
const DATA_ABSENT_REASON_URL = 'http://hl7.org/fhir/StructureDefinition/data-absent-reason';
/** An empty CQL list, which FHIR cannot otherwise distinguish from an absent value. */
const IS_EMPTY_LIST_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyList';
/** An empty CQL tuple, likewise. */
const IS_EMPTY_TUPLE_URL = 'http://hl7.org/fhir/StructureDefinition/cqf-isEmptyTuple';

/**
 * The primitive companion element that carries the value of each CQL primitive type, per the
 * FHIR type mapping in Conformance Requirement 4.3 of the Using CQL with FHIR IG. System.Long maps
 * to FHIR string in R4.
 */
const PRIMITIVE_ELEMENT: Readonly<Record<string, string>> = {
	Boolean: '_valueBoolean',
	Integer: '_valueInteger',
	Long: '_valueString',
	Decimal: '_valueDecimal',
	String: '_valueString',
	Date: '_valueDate',
	DateTime: '_valueDateTime',
	Time: '_valueTime',
};

const SYSTEM_TYPE = /^(?:System\.)?([A-Za-z]+)$/;

/** The element the IG uses for a list, a tuple, or a result of undeclared type. */
const DEFAULT_ELEMENT = '_valueBoolean';

/**
 * The value element that should carry the parameter's absence marker.
 *
 * The IG places these extensions on the value element, and a null result has no value element of
 * its own, so an engine uses the element of the type it would have sent: `_valueString` for a null
 * String, `_valueInteger` for a null Integer, and so on. The parameter's `cqf-cqlType` names that
 * type. A list, a tuple, a type with no primitive element, or a parameter that declares no type
 * uses `_valueBoolean`, the IG's "arbitrary choice of boolean" for empty lists and tuples.
 */
function markerElement(parameter: any): string {
	const typeString = declaredCqlType(parameter);
	const match = typeString === undefined ? null : SYSTEM_TYPE.exec(typeString);
	const primitive =
		match !== null && Object.hasOwn(PRIMITIVE_ELEMENT, match[1])
			? PRIMITIVE_ELEMENT[match[1]]
			: undefined;
	return primitive ?? DEFAULT_ELEMENT;
}

/**
 * True when the parameter carries a value of its own, either a `value[x]` or the `part`s of a
 * structured value. An absence marker describes a value that is not there, so a parameter that
 * does have one is not ours whatever its extensions say: the value is the result.
 */
function carriesValue(parameter: any): boolean {
	return Object.keys(parameter).some(
		key => (key.startsWith('value') && key.length > 'value'.length) || key === 'part'
	);
}

function isMarker(extension: any, url: string): boolean {
	return (
		extension !== null &&
		typeof extension === 'object' &&
		extension.url === url &&
		extension.valueBoolean === true
	);
}

function isDataAbsent(extension: any): boolean {
	return (
		extension !== null &&
		typeof extension === 'object' &&
		extension.url === DATA_ABSENT_REASON_URL &&
		extension.valueCode === 'unknown'
	);
}

/**
 * The result an absence marker declares: `null`, `[]` for an empty list or `{}` for an empty
 * tuple, or `undefined` when the parameter carries a value or no marker the IG defines.
 */
function absentValue(parameter: any): null | [] | {} | undefined {
	if (parameter === null || typeof parameter !== 'object' || carriesValue(parameter)) {
		return undefined;
	}

	const element = parameter[markerElement(parameter)];
	if (element === null || typeof element !== 'object' || !Array.isArray(element.extension)) {
		return undefined;
	}

	// First match wins, preserving the previous behaviour for an element that somehow
	// declares more than one of these.
	for (const extension of element.extension) {
		if (isDataAbsent(extension)) {
			return null;
		}
		if (isMarker(extension, IS_EMPTY_LIST_URL)) {
			return [];
		}
		if (isMarker(extension, IS_EMPTY_TUPLE_URL)) {
			return {};
		}
	}

	return undefined;
}

/** True when the parameter (or part) is an empty list: no value, and `cqf-isEmptyList`. */
export function isEmptyListMarker(parameter: any): boolean {
	return Array.isArray(absentValue(parameter));
}

/**
 * Extracts the results FHIR has no value for: a CQL null, an empty list and an empty tuple, each
 * declared by an extension on the value element rather than by a value. A marker anywhere else,
 * including on the parameter itself, is not an encoding the IG defines and is not read.
 */
export class NullEmptyExtractor extends BaseExtractor {
	protected _process(parameter: any): any {
		return absentValue(parameter);
	}
}
