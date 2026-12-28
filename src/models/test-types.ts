import type { InvalidKind, ResultInvalidKind } from '../shared/invalid-utils.js';

export interface TestExpression {
	text: string;
	invalid: InvalidKind;
}

export interface TestLibrary {
	text: string;
	invalid: InvalidKind;
}

export interface TestOutput {
	text: string;
	// For library-style tests, the name of the define whose result this output describes.
	name?: string;
	type?:
		| 'boolean'
		| 'code'
		| 'date'
		| 'dateTime'
		| 'decimal'
		| 'integer'
		| 'long'
		| 'quantity'
		| 'string'
		| 'time';
}

export interface Test {
	name: string;
	version?: string;
	versionTo?: string;
	description?: string;
	reference?: string;
	inputFile?: string;
	predicate?: boolean;
	mode?: 'strict' | 'loose';
	ordered?: boolean;
	checkOrderedFunctions?: boolean;
	// A test provides EITHER an expression OR a full CQL library (mutually exclusive; see testSchema.xsd).
	expression?: string | TestExpression;
	library?: string | TestLibrary;
	/**
	 * The CQL source of libraries the test's `library` includes (testSchema.xsd `includedLibrary`).
	 * The loader yields an array; a bare string is accepted for a single library.
	 */
	includedLibrary?: string | string[];
	/** One <capability> element parses to a bare object; two or more to an array. */
	capability?: CapabilityKV | CapabilityKV[];
	output?: string | TestOutput | string[] | TestOutput[];
	/** The evaluation request timestamp the test runs at (cqframework/cql-tests#28). */
	evaluationDateTime?: string;
	/** The timezone offset the test runs in, when only the offset matters (cql-tests#28). */
	evaluationTimezoneOffset?: string;
}

export interface TestGroup {
	name: string;
	version?: string;
	description?: string;
	reference?: string;
	notes?: string;
	/** One <capability> element parses to a bare object; two or more to an array. */
	capability?: CapabilityKV | CapabilityKV[];
	test: Test[];
}

export interface Tests {
	name: string;
	version?: string;
	description?: string;
	reference?: string;
	notes?: string;
	group: TestGroup[];
}

export interface CapabilityKV {
	code: string;
	value?: boolean | string | number | object | any[];
	system?: string;
	display?: string;
	version?: string;
}

// Internal Result type used during test execution (allows 'undefined' for invalid)
export interface InternalTestResult {
	testStatus?: 'pass' | 'fail' | 'skip' | 'error';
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
	invalid?: ResultInvalidKind;
	expression: string;
	// For library-style tests: the full CQL library source, sent to Library/$evaluate wrapped as
	// a FHIR Library resource. (For these tests, `expression` holds the name of the define whose
	// result is compared.)
	library?: string;
	// For library-style tests: the CQL source of the libraries `library` includes, published to
	// the server before it and removed after it.
	includedLibraries?: string[];
	capability?: CapabilityKV[];
	evaluationDateTime?: string;
	evaluationTimezoneOffset?: string;
	/** The evaluation request timestamp actually sent to the server. */
	evaluationTimestamp?: string;
}

// Schema-compliant TestResult type (strictly matches cql-test-results.schema.json)
export interface TestResult {
	testStatus?: 'pass' | 'fail' | 'skip' | 'error';
	skipMessage?: string;
	responseStatus?: number;
	actual?: string;
	expected?: string;
	error?: {
		message: string;
		name?: string;
		stack?: string;
	};
	testsName: string;
	groupName: string;
	testName: string;
	invalid?: InvalidKind;
	capabilities?: CapabilityKV[];
	expression: string;
	evaluationTimestamp?: string;
}
