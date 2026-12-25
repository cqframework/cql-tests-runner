import { afterEach, beforeEach, describe, expect, test, vi, Mock } from 'vitest';

import { Result, generateParametersResource } from '../src/shared/results-shared.js';
import { buildCqlLibraryResource, publishTestLibrary } from '../src/shared/library-publisher.js';
import { Test } from '../src/models/test-types.js';
import { runTest, type ExecutionContext } from '../src/shared/run-test-core.js';
import { CQLEngine } from '../src/cql-engine/cql-engine.js';
import { OnlySelection, SkipSelection } from '../src/conf/test-selection.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// The shape produced by the XML loader for the library-style test in cqframework/cql-tests#61.
const libraryCql = `library SimpleOverloadMatching version '1.0.0'

define function A(foo Decimal): 'DecimalOverload'
define function A(foo Integer): 'IntegerOverload'

define output: A(1.0)`;

// libraryCql, base-64 encoded (clb-2). Pinned as a literal so the test does not depend on
// Node globals, which the test directory has no type coverage for.
const libraryCqlBase64 =
	'bGlicmFyeSBTaW1wbGVPdmVybG9hZE1hdGNoaW5nIHZlcnNpb24gJzEuMC4wJwoKZGVmaW5lIGZ1bmN0aW9uIEEoZm9vIERlY2ltYWwpOiAnRGVjaW1hbE92ZXJsb2FkJwpkZWZpbmUgZnVuY3Rpb24gQShmb28gSW50ZWdlcik6ICdJbnRlZ2VyT3ZlcmxvYWQnCgpkZWZpbmUgb3V0cHV0OiBBKDEuMCk=';

const canonical = 'https://hl7.org/fhir/uv/cql/Library/SimpleOverloadMatching|1.0.0';

const libraryTest = (over: Partial<Test> = {}): Test =>
	({
		name: 'SimpleOverloadMatching',
		library: libraryCql,
		output: { name: 'output', text: "'DecimalOverload'" },
		capability: [],
		...over,
	}) as Test;

describe('library-style test results', () => {
	test('evaluates the define named by the output', () => {
		const result = new Result('OverloadMatching', 'OverloadMatching', libraryTest());

		expect(result.library).toBe(libraryCql);
		expect(result.expression).toBe('output');
		expect(result.expected).toBe("'DecimalOverload'");
		expect(result.invalid).toBe('false');
		expect(result.testStatus).toBeUndefined();
	});

	test('carries the invalid attribute from the library element', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({ library: { text: libraryCql, invalid: 'semantic' } })
		);

		expect(result.invalid).toBe('semantic');
		expect(result.library).toBe(libraryCql);
	});

	test('skips when the output does not name a define', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({ output: "'DecimalOverload'" })
		);

		expect(result.testStatus).toBe('skip');
		expect(result.skipMessage).toMatch(/no 'name' attribute/);
	});

	test('skips library tests with more than one named output', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({
				output: [
					{ name: 'output', text: "'DecimalOverload'" },
					{ name: 'other', text: "'IntegerOverload'" },
				],
			})
		);

		expect(result.testStatus).toBe('skip');
		expect(result.skipMessage).toMatch(/more than one named output/);
	});

	test('runs a negative test that has no output', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({ library: { text: libraryCql, invalid: 'semantic' }, output: undefined })
		);

		expect(result.testStatus).toBeUndefined();
		expect(result.invalid).toBe('semantic');
		expect(result.expression).toBe('');
		expect(result.expected).toBeUndefined();
	});

	test('skips a test with no output that does not expect an error', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({ output: undefined })
		);

		expect(result.testStatus).toBe('skip');
		expect(result.skipMessage).toBe('No output specified');
	});
});

describe('CQLLibrary resource', () => {
	test('wraps the CQL as a CQLLibrary-conformant resource', () => {
		const library = buildCqlLibraryResource(libraryCql) as any;

		expect(library.resourceType).toBe('Library');
		expect(library.url).toBe('https://hl7.org/fhir/uv/cql/Library/SimpleOverloadMatching');
		expect(library.name).toBe('SimpleOverloadMatching');
		expect(library.version).toBe('1.0.0');
		expect(library.status).toBe('active');
		expect(library.type.coding[0]).toEqual({
			system: 'http://terminology.hl7.org/CodeSystem/library-type',
			code: 'logic-library',
		});

		// clb-1: exactly one content element starting with text/cql. clb-2: base-64 data.
		expect(library.content).toHaveLength(1);
		expect(library.content[0].contentType).toBe('text/cql');
		expect(library.content[0].data).toBe(libraryCqlBase64);
	});

	test('omits version when the library declaration has none', () => {
		const library = buildCqlLibraryResource('library NoVersion\n\ndefine output: 1') as any;

		expect(library.name).toBe('NoVersion');
		expect(library.version).toBeUndefined();
	});

	test('rejects CQL with no library declaration', () => {
		expect(() => buildCqlLibraryResource('define output: 1 + 1')).toThrow(
			/no library declaration/
		);
	});

	test('rejects a library name longer than the profile allows', () => {
		const tooLong = 'A'.repeat(65);

		expect(() => buildCqlLibraryResource(`library ${tooLong}\n\ndefine output: 1`)).toThrow(
			/64 character limit/
		);
	});
});

describe('publishing a library-style test', () => {
	let fetchSpy: Mock;

	beforeEach(() => {
		fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
			status: 201,
			text: () => Promise.resolve(''),
		} as Response);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('PUTs the library and reports its canonical url', async () => {
		const published = await publishTestLibrary('http://localhost:8080/fhir', libraryCql);

		expect(published.id).toBe('cql-tests-SimpleOverloadMatching');
		expect(published.canonical).toBe(canonical);

		const [url, init] = fetchSpy.mock.calls[0];
		expect(url).toBe('http://localhost:8080/fhir/Library/cql-tests-SimpleOverloadMatching');
		expect(init.method).toBe('PUT');
		const body = JSON.parse(init.body);
		expect(body.resourceType).toBe('Library');
		expect(body.id).toBe('cql-tests-SimpleOverloadMatching');
		expect(body.content[0].data).toBe(libraryCqlBase64);
	});

	test('removes the published library again', async () => {
		const published = await publishTestLibrary('http://localhost:8080/fhir', libraryCql);
		await published.remove();

		const [url, init] = fetchSpy.mock.calls[1];
		expect(url).toBe('http://localhost:8080/fhir/Library/cql-tests-SimpleOverloadMatching');
		expect(init.method).toBe('DELETE');
	});

	test('reports a failed publish', async () => {
		fetchSpy.mockResolvedValue({
			status: 422,
			text: () => Promise.resolve('unprocessable'),
		} as Response);

		await expect(publishTestLibrary('http://localhost:8080/fhir', libraryCql)).rejects.toThrow(
			/Failed to publish library SimpleOverloadMatching.*422 unprocessable/
		);
	});

	test('a failed removal does not throw', async () => {
		const published = await publishTestLibrary('http://localhost:8080/fhir', libraryCql);
		fetchSpy.mockRejectedValue(new Error('connection reset'));

		await expect(published.remove()).resolves.toBeUndefined();
	});
});

describe('Library/$evaluate parameters', () => {
	test('references the published library by canonical url', () => {
		const result = new Result('OverloadMatching', 'OverloadMatching', libraryTest());
		const parameters = generateParametersResource(result, '$evaluate', canonical);

		expect(parameters.parameter!.map(p => p.name)).toEqual(['url', 'expression']);
		expect(parameters.parameter![0].valueCanonical).toBe(canonical);
		expect(parameters.parameter![1].valueString).toBe('output');
	});

	test('evaluates the whole library when no define is named', () => {
		const result = new Result(
			'OverloadMatching',
			'OverloadMatching',
			libraryTest({ library: { text: libraryCql, invalid: 'semantic' }, output: undefined })
		);
		const parameters = generateParametersResource(result, '$evaluate', canonical);

		expect(parameters.parameter!.map(p => p.name)).toEqual(['url']);
		expect(parameters.parameter![0].valueCanonical).toBe(canonical);
	});

	test('refuses to send a library test to the $cql operation', () => {
		const result = new Result('OverloadMatching', 'OverloadMatching', libraryTest());

		expect(() => generateParametersResource(result, '$cql', canonical)).toThrow(
			/require the Library\/\$evaluate operation/
		);
	});

	test('expression tests reference the generated library at the configured CqlFileVersion', () => {
		const result = new Result('CqlAggregateTest', 'AggregateTests', {
			name: 'FactorialOfFive',
			expression: { text: '1' },
			output: [{ text: '1' }],
			capability: [],
		} as unknown as Test);

		for (const version of ['1.0.0', '1.0.000']) {
			const parameters = generateParametersResource(result, '$evaluate', undefined, version);
			expect(parameters.parameter![0].valueCanonical).toBe(
				`https://hl7.org/fhir/uv/cql/Library/CqlAggregateTest|${version}`
			);
		}
		expect(() => generateParametersResource(result, '$evaluate')).toThrow(
			/Build\.CqlFileVersion/
		);
	});

	test('requires the library to have been published', () => {
		const result = new Result('OverloadMatching', 'OverloadMatching', libraryTest());

		expect(() => generateParametersResource(result, '$evaluate')).toThrow(
			/canonical url of the published library/
		);
	});
});

// The shape of cqframework/cql-tests' FluentSameSignatureEarlierIncludeWins: a test library
// that includes two libraries supplied alongside it as <includedLibrary> elements.
const includedA = `library IncludeOrderA version '1.0.0'

define fluent function tag(x Integer): 'A'`;
const includedB = `library IncludeOrderB version '1.0.0'

define fluent function tag(x Integer): 'B'`;
const includingCql = `library IncludeOrder version '1.0.0'

include IncludeOrderA version '1.0.0' called A
include IncludeOrderB version '1.0.0' called B

define output: 1.tag()`;

const includingTest = (over: Partial<Test> = {}): Test =>
	({
		name: 'IncludeOrder',
		includedLibrary: [includedA, includedB],
		library: includingCql,
		output: { name: 'output', text: "'A'" },
		capability: [],
		...over,
	}) as Test;

describe('included libraries', () => {
	test('are carried on the result in document order', () => {
		const result = new Result('FunctionResolution', 'IncludedLibraries', includingTest());

		expect(result.includedLibraries).toEqual([includedA, includedB]);
		expect(result.library).toBe(includingCql);
		expect(result.testStatus).toBeUndefined();
	});

	test('accept a single library given as a bare string', () => {
		const result = new Result(
			'FunctionResolution',
			'IncludedLibraries',
			includingTest({ includedLibrary: includedA })
		);

		expect(result.includedLibraries).toEqual([includedA]);
	});

	test('are absent when the test has none', () => {
		const result = new Result('OverloadMatching', 'OverloadMatching', libraryTest());

		expect(result.includedLibraries).toBeUndefined();
	});

	test('skip an expression test, which has no library to include them', () => {
		const result = new Result('Suite', 'Group', {
			name: 'Expression',
			includedLibrary: [includedA],
			expression: '1',
			output: '1',
		} as Test);

		expect(result.testStatus).toBe('skip');
		expect(result.skipMessage).toMatch(/only supported for library-style tests/);
	});
});

describe('loading included libraries', () => {
	let dir: string;

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	const load = async (includes: string[]) => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cql-tests-'));
		fs.writeFileSync(
			path.join(dir, 'Includes.xml'),
			`<tests xmlns="http://hl7.org/fhirpath/tests" name="Includes">
	<group name="Group">
		<test name="Test">
${includes.map(src => `			<includedLibrary>${src}</includedLibrary>`).join('\n')}
			<library>${includingCql}</library>
			<output name="output">'A'</output>
		</test>
	</group>
</tests>`
		);
		vi.stubEnv('CQL_TESTS_PATH', dir);
		vi.resetModules();
		const { TestLoader } = await import('../src/loaders/test-loader.js');
		return TestLoader.load()[0].group[0].test[0] as Test;
	};

	test('yields an array for one included library', async () => {
		const loaded = await load([includedA]);

		expect(loaded.includedLibrary).toEqual([includedA]);
	});

	test('yields an array in document order for several', async () => {
		const loaded = await load([includedA, includedB]);

		expect(loaded.includedLibrary).toEqual([includedA, includedB]);
	});
});

describe('running a test with included libraries', () => {
	const baseUrl = 'http://localhost:8080/fhir';

	const contextFor = (): ExecutionContext => {
		const cqlEngine = new CQLEngine(baseUrl, '$evaluate');
		return {
			config: {
				FhirServer: { BaseUrl: baseUrl, CqlOperation: '$evaluate' },
				Build: { CqlFileVersion: '1.0.0' },
			} as any,
			cqlEngine,
			cvl: { parse: (text: string) => text },
			tests: [],
			resultExtractor: { extract: () => "'A'" } as any,
			skip: new SkipSelection([]),
			only: new OnlySelection([]),
			runInstant: new Date('2026-12-25T12:00:00Z'),
		};
	};

	const calls = () =>
		(global.fetch as any).mock.calls.map(
			([url, init]: [string, any]) => `${init.method} ${url}`
		);

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('publishes them before the test library and removes them after it', async () => {
		vi.spyOn(global, 'fetch').mockImplementation((async () => ({
			status: 200,
			text: () => Promise.resolve(''),
			json: () => Promise.resolve({ resourceType: 'Parameters', parameter: [] }),
		})) as any);
		const result = new Result('FunctionResolution', 'IncludedLibraries', includingTest());

		await runTest(result, contextFor());

		expect(calls()).toEqual([
			`PUT ${baseUrl}/Library/cql-tests-IncludeOrderA`,
			`PUT ${baseUrl}/Library/cql-tests-IncludeOrderB`,
			`PUT ${baseUrl}/Library/cql-tests-IncludeOrder`,
			expect.stringMatching(/^POST .*\$evaluate$/),
			`DELETE ${baseUrl}/Library/cql-tests-IncludeOrder`,
			`DELETE ${baseUrl}/Library/cql-tests-IncludeOrderB`,
			`DELETE ${baseUrl}/Library/cql-tests-IncludeOrderA`,
		]);
		const evaluate = JSON.parse((global.fetch as any).mock.calls[3][1].body);
		expect(evaluate.parameter[0].valueCanonical).toBe(
			'https://hl7.org/fhir/uv/cql/Library/IncludeOrder|1.0.0'
		);
	});

	test('removes the libraries already published when a later one fails to publish', async () => {
		vi.spyOn(global, 'fetch').mockImplementation((async (url: string, init: any) => ({
			status: init.method === 'PUT' && url.endsWith('IncludeOrderB') ? 422 : 200,
			text: () => Promise.resolve(''),
			json: () => Promise.resolve({ resourceType: 'Parameters', parameter: [] }),
		})) as any);
		const result = new Result('FunctionResolution', 'IncludedLibraries', includingTest());

		await runTest(result, contextFor());

		expect(result.testStatus).toBe('error');
		expect(result.error?.message).toMatch(/Failed to publish library IncludeOrderB/);
		expect(calls()).toEqual([
			`PUT ${baseUrl}/Library/cql-tests-IncludeOrderA`,
			`PUT ${baseUrl}/Library/cql-tests-IncludeOrderB`,
			`DELETE ${baseUrl}/Library/cql-tests-IncludeOrderA`,
		]);
	});
});
