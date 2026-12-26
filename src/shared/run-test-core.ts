import { ConfigLoader } from '../conf/config-loader.js';
import { CQLEngine } from '../cql-engine/cql-engine.js';
import { TestLoader } from '../loaders/test-loader.js';
import { generateParametersResource, responseIndicatesError } from './results-shared.js';
import type { InternalTestResult, Tests } from '../models/test-types.js';
import { ServerConnectivity } from './server-connectivity.js';
import { ResultExtractor } from '../extractors/result-extractor.js';
import { buildExtractor } from '../server/extractor-builder.js';
import { createConfigFromData } from '../server/config-utils.js';
import { ValueMap } from '../extractors/value-map.js';
import { resultsEqual } from './results-utils.js';
import { formatActualValue } from '../test-results/cql-test-results.js';
import { publishTestLibrary } from './library-publisher.js';
import type { PublishedLibrary } from './library-publisher.js';
import {
	declaresOperation,
	readCqlVersions,
	readServerSoftware,
	resolveValue,
} from '../cql-engine/capability-statement.js';
import type { OnlySelection, SkipSelection } from '../conf/test-selection.js';
import { TIMEZONE_HEADER_NAME, resolveEvaluationTiming } from './evaluation-context.js';
import {
	effectiveEvaluationOffsetMinutes,
	probeEvaluationRequestSupport,
} from './evaluation-request-probe.js';
import { expectsError } from './invalid-utils.js';

/**
 * Shared execution state for a test run: the resolved config, the engine, the CVL parser,
 * the loaded test suites, the value extractor, and the skip/only filters. Built once per
 * run and threaded through every {@link runTest} call.
 */
export interface ExecutionContext {
	config: ConfigLoader;
	cqlEngine: CQLEngine;
	cvl: any;
	tests: Tests[];
	resultExtractor: ResultExtractor;
	skip: SkipSelection;
	only: OnlySelection;
	/** The start of the run: the evaluation request timestamp of every test that does not set one. */
	runInstant: Date;
}

/**
 * Builds the shared execution context from config data: resolves config, verifies server
 * connectivity, constructs the engine, loads the CVL parser and test suites, and builds the
 * extractor and skip/only filters. Used by both the CLI ({@link TestRunner}) and server
 * ({@link TestExecutionService}) entry points so they run tests identically.
 */
export async function createExecutionContext(configData: any): Promise<ExecutionContext> {
	const config = createConfigFromData(configData);
	const serverBaseUrl = config.FhirServer.BaseUrl;
	const cqlEndpoint = config.CqlEndpoint;

	await ServerConnectivity.verifyServerConnectivity(serverBaseUrl);

	const build = config.Build;
	const cqlEngine = new CQLEngine(
		serverBaseUrl,
		cqlEndpoint,
		build?.cqlTranslator ?? '',
		build?.cqlTranslatorVersion ?? '',
		build?.cqlEngine ?? '',
		build?.cqlEngineVersion ?? ''
	);
	// Prefer what the server declares about its CQL implementation (cqf-supportedCqlVersion, plus any
	// configured extensions), falling back to the configured values; the source is logged.
	await applyEngineVersions(cqlEngine, config);

	cqlEngine.evaluationRequestSupport = await probeEvaluationRequestSupport(
		cqlEngine.apiUrl!,
		config.FhirServer.CqlOperation
	);
	const {
		defaultTimezoneOffset,
		timestampParameterHonored,
		timezoneHeaderHonored,
		serverTimezoneOffset,
	} = cqlEngine.evaluationRequestSupport;
	const describe = (honored: boolean | null) =>
		honored === null ? 'unknown' : honored ? 'yes' : 'no';
	console.log(
		`Evaluation requests default to timezone offset ${defaultTimezoneOffset}; server honours ` +
			`timestamp parameter: ${describe(timestampParameterHonored)}, ` +
			`Timezone header: ${describe(timezoneHeaderHonored)}` +
			(serverTimezoneOffset !== null
				? `; results are compared at the server's own offset ${serverTimezoneOffset}`
				: '')
	);

	// @ts-expect-error - cvl.mjs has no declaration file
	const cvlModule = await import('../../cvl/cvl.mjs');
	const cvl = cvlModule.default;

	const tests = TestLoader.load();
	const resultExtractor = buildExtractor();
	const skip = config.skipSelection();
	const only = config.onlySelection();

	return {
		config,
		cqlEngine,
		cvl,
		tests,
		resultExtractor,
		skip,
		only,
		runInstant: new Date(),
	};
}

/**
 * Resolves the engine/translator/CQL versions onto `cqlEngine`, preferring values the server
 * declares in its CapabilityStatement and falling back to the configuration file for anything it
 * does not declare. Also checks that the configured operation is one the server advertises.
 *
 * Nothing here fails a run: an unreachable or uninformative CapabilityStatement leaves every value
 * at its configured setting, which is the behaviour from before detection existed.
 */
async function applyEngineVersions(cqlEngine: CQLEngine, config: ConfigLoader): Promise<void> {
	const build = config.Build;
	const capabilityStatement = await cqlEngine.fetch();
	const declared = readCqlVersions(capabilityStatement, build?.CapabilityVersionExtensions);

	const resolved = {
		cqlVersion: resolveValue(declared.cqlVersion, build?.CqlVersion || '1.5'),
		cqlEngine: resolveValue(declared.cqlEngine, build?.cqlEngine),
		cqlEngineVersion: resolveValue(declared.cqlEngineVersion, build?.cqlEngineVersion),
		cqlTranslator: resolveValue(declared.cqlTranslator, build?.cqlTranslator),
		cqlTranslatorVersion: resolveValue(
			declared.cqlTranslatorVersion,
			build?.cqlTranslatorVersion
		),
	};

	cqlEngine.cqlVersion = resolved.cqlVersion.value;
	cqlEngine.cqlEngine = resolved.cqlEngine.value;
	cqlEngine.cqlEngineVersion = resolved.cqlEngineVersion.value;
	cqlEngine.cqlTranslator = resolved.cqlTranslator.value;
	cqlEngine.cqlTranslatorVersion = resolved.cqlTranslatorVersion.value;

	const fromServer = Object.entries(resolved)
		.filter(([, r]) => r.source === 'capability-statement')
		.map(([field, r]) => `${field}=${r.value}`);
	if (fromServer.length > 0) {
		console.log(`Versions declared by the server: ${fromServer.join(', ')}`);
	} else if (capabilityStatement !== undefined) {
		console.log(
			'The server declares no CQL version (cqf-supportedCqlVersion) or configured version extension; using the configured values.'
		);
	}
	const configuredCqlVersion = build?.CqlVersion;
	if (
		resolved.cqlVersion.source === 'capability-statement' &&
		configuredCqlVersion &&
		compareVersions(configuredCqlVersion, resolved.cqlVersion.value) !== 0
	) {
		console.warn(
			`The server declares CQL ${resolved.cqlVersion.value}, but Build.CqlVersion is ${configuredCqlVersion}; tests are gated at ${resolved.cqlVersion.value}.`
		);
	}

	// The FHIR server's own software is not the CQL engine's identity, so it is reported alongside
	// rather than substituted for it.
	const software = readServerSoftware(capabilityStatement);
	if (software.name !== undefined || software.version !== undefined) {
		console.log(
			`FHIR server software: ${software.name ?? 'unknown'} ${software.version ?? ''}`.trim() +
				(software.fhirVersion !== undefined ? ` (FHIR ${software.fhirVersion})` : '')
		);
	}

	const operation = config.FhirServer.CqlOperation;
	const supported = declaresOperation(capabilityStatement, operation);
	if (supported === false) {
		console.warn(
			`The server's CapabilityStatement does not declare the ${operation} operation this run is configured to use; tests are likely to fail.`
		);
	}
}

/**
 * Compares two dotted version strings (e.g. "1.5.2"). Returns -1 if a < b, 1 if a > b, 0 if equal.
 * Missing/blank segments are treated as 0.
 */
export function compareVersions(versionA: string | undefined, versionB: string | undefined): number {
	const partsA = String(versionA ?? '')
		.trim()
		.split('.')
		.map(n => parseInt(n, 10) || 0);
	const partsB = String(versionB ?? '')
		.trim()
		.split('.')
		.map(n => parseInt(n, 10) || 0);

	const maxLength = Math.max(partsA.length, partsB.length);
	for (let i = 0; i < maxLength; i++) {
		const numA = partsA[i] ?? 0;
		const numB = partsB[i] ?? 0;
		if (numA !== numB) {
			return numA < numB ? -1 : 1;
		}
	}
	return 0;
}

/**
 * Returns a human-readable reason if the test is out of scope for the engine's CQL version
 * (engine older than the test's `version`, or newer than its `versionTo`), or null if it applies.
 */
export function versionSkipReason(
	engineVersion: string | null | undefined,
	result: InternalTestResult
): string | null {
	if (!engineVersion) return null;
	if (result.testVersion && compareVersions(engineVersion, result.testVersion) < 0) {
		return `test version ${result.testVersion} not applicable to engine version ${engineVersion}`;
	}
	if (result.testVersionTo && compareVersions(engineVersion, result.testVersionTo) > 0) {
		return `test versionTo ${result.testVersionTo} not applicable to engine version ${engineVersion}`;
	}
	return null;
}

function logSkip(result: InternalTestResult): void {
	console.log(
		'Test %s:%s:%s status: %s skipMessage: %s',
		result.testsName,
		result.groupName,
		result.testName,
		result.testStatus,
		result.skipMessage
	);
}

/**
 * Runs a single test against the engine and records its outcome on `result`. Applies skip
 * precedence (pre-marked skip → OnlyList → config SkipList → version gating), then POSTs the
 * expression, extracts the actual value, and classifies pass/fail/error. A test whose `invalid`
 * attribute names any of the four error kinds passes only when the engine actually erred.
 *
 * This is the single implementation shared by the CLI and server runners — both use `fetch` and
 * identical classification, so a test scores the same regardless of how it is invoked.
 */
export async function runTest(
	result: InternalTestResult,
	ctx: ExecutionContext
): Promise<InternalTestResult> {
	const { config, cqlEngine, cvl, resultExtractor, skip, only, runInstant } = ctx;
	const apiUrl = cqlEngine.apiUrl!;
	const skipReason = skip.reasonFor(result);

	// Skip precedence.
	if (result.testStatus === 'skip') {
		if (!result.skipMessage?.trim()) {
			result.skipMessage = 'Skipped by cql-tests-runner';
		}
		logSkip(result);
		return result;
	} else if (!only.includes(result)) {
		result.testStatus = 'skip';
		result.skipMessage = 'Skipped by OnlyList filter';
		logSkip(result);
		return result;
	} else if (skipReason !== undefined) {
		result.testStatus = 'skip';
		result.skipMessage = `Skipped by config: ${skipReason}`;
		logSkip(result);
		return result;
	} else if (result.library !== undefined && config.FhirServer.CqlOperation !== '$evaluate') {
		// A whole CQL library can only be evaluated via Library/$evaluate, which needs the
		// library published first; $cql takes an expression and has no way to carry one.
		result.testStatus = 'skip';
		result.skipMessage =
			'Library-style tests require a server configured for the Library/$evaluate operation';
		logSkip(result);
		return result;
	}

	// Version gating — applies to both the CLI and server paths.
	const versionSkip = versionSkipReason(cqlEngine.cqlVersion, result);
	if (versionSkip) {
		result.testStatus = 'skip';
		result.skipMessage = `Skipped: ${versionSkip}`;
		logSkip(result);
		return result;
	}

	// The evaluation request timestamp: the test's own, or the run's start in the test's offset
	// (UTC unless the test says otherwise). An unusable timing attribute is a defect in the test.
	const timing = resolveEvaluationTiming(result, runInstant);
	if (!timing.ok) {
		result.testStatus = 'error';
		result.error = { message: timing.message, name: 'InvalidTestDefinition' };
		console.log(
			'Test %s:%s:%s status: %s error: %s',
			result.testsName,
			result.groupName,
			result.testName,
			result.testStatus,
			timing.message
		);
		return result;
	}
	result.evaluationTimestamp = timing.timestamp;

	let publishedLibrary: PublishedLibrary | undefined;

	try {
		console.log('Running test %s:%s:%s', result.testsName, result.groupName, result.testName);

		// A library-style test's CQL has to exist on the server before Library/$evaluate can
		// resolve it by canonical url; it is removed again in the finally below.
		if (result.library !== undefined) {
			publishedLibrary = await publishTestLibrary(config.FhirServer.BaseUrl, result.library);
		}

		const data = generateParametersResource(
			result,
			config.FhirServer.CqlOperation,
			publishedLibrary?.canonical,
			config.Build.CqlFileVersion,
			timing.timestamp
		);

		// The timestamp goes both as the operation's `timestamp` input and as the client-timezone
		// header Using CQL With FHIR recommends; a server that supports neither ignores both.
		const response = await fetch(apiUrl, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				[TIMEZONE_HEADER_NAME]: timing.timestamp,
			},
			body: JSON.stringify(data),
		});

		result.responseStatus = response.status;
		const responseBody = await response.json();
		const parsedExpected =
			result.expected !== undefined ? cvl.parse(result.expected) : undefined;
		result.actual = resultExtractor.extract(responseBody, {
			singletonListKeys: ValueMap.singletonListKeysFromExpected(parsedExpected),
		});
		const invalid = result.invalid;
		const erroredOut = responseIndicatesError(response.status, responseBody);

		if (expectsError(invalid)) {
			// The expression is expected to error; it passes only if the engine erred. All four
			// error kinds (syntax, semantic, execution, true) are treated alike here — the test
			// asks for a failure, and the runner does not police which kind the engine produced.
			result.testStatus = erroredOut ? 'pass' : 'fail';
		} else if (!erroredOut) {
			// A DateTime the test writes without an offset is read at the offset the evaluation
			// ran at: the requested one, or, for a test that sets no timing of its own, the
			// server's own offset if the server ignores the request.
			const evaluationOffsetMinutes = effectiveEvaluationOffsetMinutes(
				cqlEngine.evaluationRequestSupport,
				timing.offsetMinutes,
				result.evaluationDateTime !== undefined || result.evaluationTimezoneOffset !== undefined
			);
			result.testStatus = resultsEqual(parsedExpected, result.actual, { evaluationOffsetMinutes })
				? 'pass'
				: 'fail';
		} else {
			result.testStatus = 'fail';
		}
	} catch (error: any) {
		result.testStatus = 'error';
		result.error = {
			message: error.message,
			name: error.name || 'Error',
			stack: error.stack,
		};
	} finally {
		// Remove the library whether or not evaluation succeeded, so a failing test does not
		// leave a resource behind on the server for the next run to trip over.
		await publishedLibrary?.remove();
	}

	console.log(
		'Test %s:%s:%s status: %s expected: %s actual: %s',
		result.testsName,
		result.groupName,
		result.testName,
		result.testStatus,
		result.expected,
		// String(object) yields "[object Object]", losing list and interval structure, so
		// render the actual in CQL syntax the way the results file does.
		formatActualValue(result.actual)
	);

	return result;
}
