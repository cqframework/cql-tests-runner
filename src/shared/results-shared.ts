import type { Tests, Test, InternalTestResult, CapabilityKV } from '../models/test-types.js';
import type { Parameters } from 'fhir/r4';
import { TIMESTAMP_PARAMETER_NAME } from './evaluation-context.js';
import { expectsError } from './invalid-utils.js';
import type { ResultInvalidKind } from './invalid-utils.js';

/**
 * The XML parser yields a bare object when an element declares exactly one <capability>
 * and an array only for two or more, so both shapes have to be tolerated.
 */
function normalizeCapabilities(capability: CapabilityKV | CapabilityKV[] | undefined): CapabilityKV[] {
	const declared = Array.isArray(capability)
		? capability
		: capability !== undefined && capability !== null
			? [capability]
			: [];

	return declared.map(({ code, value }) => ({ code, value }));
}

export class Result implements InternalTestResult {
	testStatus!: 'pass' | 'fail' | 'skip' | 'error';
	skipMessage?: string;
	responseStatus?: number;
	actual?: any;
	expected?: string;
	error?: {
		message: string;
		name?: string;
		stack?: string;
	};
	testsName: string;
	groupName: string;
	testName: string;
	testVersion?: string;
	testVersionTo?: string;
	invalid: ResultInvalidKind;
	expression: string;
	library?: string;
	includedLibraries?: string[];
	capability: CapabilityKV[] = [];
	evaluationDateTime?: string;
	evaluationTimezoneOffset?: string;
	evaluationTimestamp?: string;

	constructor(
		testsName: string,
		groupName: string,
		test: Test,
		groupCapability?: CapabilityKV | CapabilityKV[]
	) {
		this.testsName = testsName;
		this.groupName = groupName;
		this.testName = test.name;
		this.testVersion = test.version;
		this.testVersionTo = test.versionTo;
		this.evaluationDateTime = test.evaluationDateTime;
		this.evaluationTimezoneOffset = test.evaluationTimezoneOffset;

		if (test.library !== undefined) {
			// Library-style test: the whole CQL library is sent to Library/$evaluate as an inline
			// FHIR Library resource, and `expression` names the define whose result is compared.
			// The define name comes from the output's `name` attribute (testSchema.xsd).
			if (typeof test.library === 'string') {
				this.invalid = 'false';
				this.library = test.library;
			} else {
				this.invalid = test.library.invalid;
				this.library = test.library.text;
			}

			this.expression = '';
			const outputs = Array.isArray(test.output) ? test.output : [test.output];
			if (test.output === undefined) {
				// A negative test has no output and so no define to name: the whole library is
				// evaluated and the engine is expected to report the error. Whether a missing
				// output is allowed depends on `invalid`, which the shared check below decides.
			} else if (outputs.length > 1) {
				// The schema allows one output per define; the result model holds a single
				// expected value, so multi-define libraries can't be compared yet.
				this.testStatus = 'skip';
				this.skipMessage =
					'Library-style tests with more than one named output are not yet supported';
			} else {
				const out = outputs[0];
				const defineName = typeof out === 'object' ? out.name : undefined;
				if (defineName) {
					this.expression = defineName;
				} else {
					this.testStatus = 'skip';
					this.skipMessage =
						"Library-style test output has no 'name' attribute naming the define to evaluate";
				}
			}
		} else if (typeof test.expression !== 'string') {
			if (test.expression === undefined) {
				this.invalid = 'undefined';
				this.expression = 'undefined';
			} else {
				this.invalid = test.expression.invalid;
				this.expression = test.expression.text;
			}
		} else {
			this.invalid = 'false';
			this.expression = test.expression;
		}

		if (test.output !== undefined) {
			if (typeof test.output !== 'string' && !Array.isArray(test.output)) {
				// TODO: Structure the result if it can be structured (i.e. is one of the expected types)
				this.expected = test.output.text;
			} else {
				this.expected = test.output as string;
			}
		} else if (!expectsError(this.invalid)) {
			// No output is expected only when the expression is marked invalid — any of the four
			// error kinds means the test expects the engine to fail. Otherwise there is nothing
			// to compare against, so skip.
			this.testStatus = 'skip';
			this.skipMessage = 'No output specified';
		}

		// Libraries the test's library includes (testSchema.xsd `includedLibrary`). They are
		// published to the server ahead of the test's own library, so only a library-style test
		// can use them; an expression is evaluated in the generated library, which includes none.
		const included = test.includedLibrary;
		const includedLibraries =
			included === undefined ? [] : Array.isArray(included) ? included : [included];
		if (includedLibraries.length > 0) {
			if (test.library === undefined) {
				this.testStatus = 'skip';
				this.skipMessage = "'includedLibrary' is only supported for library-style tests";
			} else {
				this.includedLibraries = includedLibraries;
			}
		}

		// A <capability> on the enclosing <group> applies to every test in it, so the
		// capabilities a test exercises are the union of its own and its group's. Most
		// tests restate their group's capability, in which case the union is identical to
		// the test's own; the ones that matter are those declaring none, which would
		// otherwise report no capabilities at all. A test's own entry wins on a repeated
		// code, since it is the more specific declaration.
		const merged = new Map<string, CapabilityKV>();
		for (const capability of normalizeCapabilities(groupCapability)) {
			merged.set(capability.code, capability);
		}
		for (const capability of normalizeCapabilities(test.capability)) {
			merged.set(capability.code, capability);
		}

		this.capability = [...merged.values()];
	}
}

export async function generateEmptyResults(
	tests: Tests[],
	quickTest: boolean
): Promise<Result[][]> {
	console.log('QuickTest: ' + quickTest);

	let results: Result[] = [];
	let groupResults: Result[][] = [];

	for (const ts of tests) {
		console.log('Tests: ' + ts.name);
		let groupTests: Result[] = [];

		for (const group of ts.group) {
			console.log('    Group: ' + group.name);
			let test = group.test;

			if (test != undefined) {
				for (const t of test) {
					console.log('        Test: ' + t.name);
					const r = new Result(ts.name, group.name, t, group.capability);
					results.push(r);
					groupTests.push(r);
				}
			}

			if (quickTest) {
				break; // Only load 1 group for testing
			}
		}

		groupResults.push(groupTests);

		if (quickTest) {
			break; // Only load 1 test set for testing
		}
	}

	return groupResults;
}

/**
 * Determines whether a CQL evaluation response represents an error. Used to decide
 * whether `invalid="true"`/`invalid="semantic"` tests pass (an error is expected).
 *
 * The engine does not always signal a run-time error with a non-2xx HTTP status: the
 * FHIR `$cql`/`$evaluate` operations typically return HTTP 200 with a `Parameters`
 * resource carrying an `evaluation error` parameter (an OperationOutcome). We treat
 * both a non-2xx status and the presence of that parameter as an error.
 */
export function responseIndicatesError(status: number | undefined, responseBody: any): boolean {
	if (status !== undefined && (status < 200 || status >= 300)) {
		return true;
	}
	const parameters = responseBody?.parameter;
	if (Array.isArray(parameters)) {
		return parameters.some((p: any) => p?.name === 'evaluation error');
	}
	return false;
}

/**
 * Builds the operation's input Parameters. `timestamp`, when given, is sent as the evaluation
 * request timestamp (the `timestamp` input of $cql and Library/$evaluate in Using CQL With FHIR);
 * a server that does not define the parameter ignores it.
 */
export function generateParametersResource(
	result: InternalTestResult,
	cqlEndpoint: string,
	libraryCanonical?: string,
	cqlFileVersion?: string,
	timestamp?: string
): Parameters {
	const data = buildOperationParameters(result, cqlEndpoint, libraryCanonical, cqlFileVersion);
	if (timestamp !== undefined) {
		data.parameter!.push({ name: TIMESTAMP_PARAMETER_NAME, valueDateTime: timestamp });
	}
	return data;
}

function buildOperationParameters(
	result: InternalTestResult,
	cqlEndpoint: string,
	libraryCanonical?: string,
	cqlFileVersion?: string
): Parameters {
	let data: Parameters;

	// Library-style tests carry a complete CQL library, which only Library/$evaluate can accept.
	// The $cql operation has no way to carry library source — its `library` parameter resolves by
	// canonical url only, and its `expression` parameter is an expression of CQL, not the text of
	// a library. The library is published to the server first (see publishTestLibrary) and
	// referenced here by canonical url.
	if (result.library !== undefined) {
		if (cqlEndpoint !== '$evaluate') {
			throw new Error(
				`Library-style tests require the Library/$evaluate operation; configured operation is ${cqlEndpoint}`
			);
		}

		if (libraryCanonical === undefined) {
			throw new Error(
				'Library-style tests require the canonical url of the published library'
			);
		}

		return {
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'url',
					valueCanonical: libraryCanonical,
				},
				// `expression` (0..*) names the define to evaluate; the response is keyed by that name.
				// A negative test names no define, so the whole library is evaluated.
				...(result.expression
					? [{ name: 'expression', valueString: result.expression }]
					: []),
			],
		};
	}

	// Check if the last part is $cql or $evaluate
	if (cqlEndpoint === '$cql') {
		data = {
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'expression',
					valueString: result.expression,
				},
			],
		};
	} else if (cqlEndpoint === '$evaluate') {
		if (!cqlFileVersion) {
			throw new Error(
				'The Library/$evaluate operation requires the configured Build.CqlFileVersion'
			);
		}
		data = {
			resourceType: 'Parameters',
			parameter: [
				{
					name: 'url',
					valueCanonical:
						// Version must match the `library ... version` literal build-cql stamps into
						// the generated libraries, i.e. the configured Build.CqlFileVersion.
						'https://hl7.org/fhir/uv/cql/Library/' + result.testsName + '|' + cqlFileVersion,
				},
				{
					name: 'expression',
					valueString: '' + result.groupName + '.' + result.testName + '',
				},
			],
		};
	} else {
		console.log('The URL does not end with $cql or $evaluate');
		throw new Error('Invalid CQL endpoint');
	}

	return data;
}
