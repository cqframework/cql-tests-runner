/**
 * Reads what a server's CapabilityStatement can tell us about the CQL implementation under test.
 *
 * Two very different things come out of a CapabilityStatement, and it is worth keeping them apart:
 *
 * - **Operation support** is declared by base FHIR and is reliable. A server lists the system-level
 *   `$cql` operation and the `Library` `$evaluate` operation, so the configured `CqlOperation` can
 *   be checked before a run instead of failing test by test.
 * - **The CQL language version has a registered extension.** The Using CQL with FHIR IG's
 *   CQL CapabilityStatement profile puts `cqf-supportedCqlVersion` ({@link SUPPORTED_CQL_VERSION_URL},
 *   a `valueString`, 0..*) on `CapabilityStatement.rest`, one per CQL version the server supports.
 *   It is read by default; a server that declares several versions is gated at the highest.
 * - **Engine and translator names and versions have no registered extension.** There is no url to
 *   rely on, so this module invents none: a deployment whose server does publish them configures
 *   the extension urls (`Build.CapabilityVersionExtensions`), and otherwise the configured values
 *   stand.
 *
 * `software.name`/`software.version` are deliberately *not* treated as the CQL engine's identity:
 * they describe the FHIR server (for example "HAPI FHIR Server" 9.0.0), which is a different
 * product from the CQL engine it hosts (for example the CQF engine 5.8.0). Reporting one as the
 * other would record a wrong engine version, and — if it reached `CqlVersion` — silently change
 * which tests are version-gated. They are reported separately as server provenance instead.
 */

/**
 * The extension the Using CQL with FHIR IG's CQL CapabilityStatement profile
 * (http://hl7.org/fhir/uv/cql/StructureDefinition/cql-capabilitystatement) defines on
 * `CapabilityStatement.rest` for each CQL version the server supports, e.g. "1.5" or "1.5.3".
 */
export const SUPPORTED_CQL_VERSION_URL =
	'http://hl7.org/fhir/StructureDefinition/cqf-supportedCqlVersion';

/**
 * The CQL implementation values a server can be asked to declare. Which extension carries each one
 * is supplied by configuration rather than assumed here — see {@link CapabilityVersionExtensions}.
 */
export const CQL_VERSION_FIELDS = [
	'cqlVersion',
	'cqlEngine',
	'cqlEngineVersion',
	'cqlTranslator',
	'cqlTranslatorVersion',
] as const;

export type CqlVersionField = (typeof CQL_VERSION_FIELDS)[number];

/**
 * Maps a CQL implementation value to the extension url a particular server publishes it under.
 *
 * `cqlVersion` defaults to {@link SUPPORTED_CQL_VERSION_URL}. The other four have no registered
 * extension, so the runner does not guess at urls: a deployment that has a server publishing them
 * configures the mapping, and otherwise they fall back to the configured values.
 */
export type CapabilityVersionExtensions = Partial<Record<CqlVersionField, string>>;

/** Where a reported value came from. Recorded so a report is never ambiguous about provenance. */
export type ValueSource = 'capability-statement' | 'config';

export interface ResolvedValue {
	value: string;
	source: ValueSource;
}

export interface ServerSoftware {
	name?: string;
	version?: string;
	fhirVersion?: string;
}

/** The FHIR server's own software identity — not the CQL engine's. */
export function readServerSoftware(capabilityStatement: any): ServerSoftware {
	if (capabilityStatement === null || typeof capabilityStatement !== 'object') {
		return {};
	}
	const software = capabilityStatement.software;
	return {
		name: typeof software?.name === 'string' ? software.name : undefined,
		version: typeof software?.version === 'string' ? software.version : undefined,
		fhirVersion:
			typeof capabilityStatement.fhirVersion === 'string'
				? capabilityStatement.fhirVersion
				: undefined,
	};
}

/** Every non-blank `valueString`/`valueCode` of the extensions with the given url, in order. */
function extensionValues(extensions: any, url: string): string[] {
	if (!Array.isArray(extensions)) {
		return [];
	}
	const values: string[] = [];
	for (const extension of extensions) {
		if (extension === null || typeof extension !== 'object') continue;
		if (extension.url !== url) continue;
		if (typeof extension.valueString === 'string' && extension.valueString.trim() !== '') {
			values.push(extension.valueString.trim());
		} else if (typeof extension.valueCode === 'string' && extension.valueCode.trim() !== '') {
			values.push(extension.valueCode.trim());
		}
	}
	return values;
}

/** Numeric dotted-version order ("1.5" < "1.5.3" < "2.0"); missing segments count as 0. */
function versionOrder(a: string, b: string): number {
	const pa = a.split('.').map(n => parseInt(n, 10) || 0);
	const pb = b.split('.').map(n => parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d !== 0) return d;
	}
	return 0;
}

/**
 * The CQL implementation versions a server publishes, looked up on its `rest` entry and on the
 * statement itself. `cqlVersion` is read from {@link SUPPORTED_CQL_VERSION_URL} unless configured
 * otherwise, and when several versions are declared the highest is returned. The other fields are
 * read only from configured urls. Fields the server says nothing about are left absent so a caller
 * can tell "not declared" from "declared as empty" and fall back rather than record a guess.
 */
export function readCqlVersions(
	capabilityStatement: any,
	extensionUrls: CapabilityVersionExtensions = {}
): Partial<Record<CqlVersionField, string>> {
	const found: Partial<Record<CqlVersionField, string>> = {};
	if (capabilityStatement === null || typeof capabilityStatement !== 'object') {
		return found;
	}

	const restEntries = Array.isArray(capabilityStatement.rest) ? capabilityStatement.rest : [];
	const extensionSets = [
		...restEntries.map((entry: any) => entry?.extension),
		capabilityStatement.extension,
	];
	const urls: CapabilityVersionExtensions = {
		cqlVersion: SUPPORTED_CQL_VERSION_URL,
		...extensionUrls,
	};

	for (const field of CQL_VERSION_FIELDS) {
		const url = urls[field]?.trim();
		if (url === undefined || url === '') {
			continue;
		}
		const values = extensionSets.flatMap(extensions => extensionValues(extensions, url));
		if (values.length === 0) {
			continue;
		}
		found[field] =
			field === 'cqlVersion'
				? values.reduce((max, v) => (versionOrder(v, max) > 0 ? v : max))
				: values[0];
	}

	return found;
}

/**
 * Prefers what the server declared, falling back to the configured value. A blank configured value
 * still yields a `config` source: it is what the run was configured with, and reporting it as
 * server-declared would be wrong.
 */
export function resolveValue(
	declared: string | undefined,
	configured: string | undefined
): ResolvedValue {
	if (declared !== undefined && declared.trim() !== '') {
		return { value: declared, source: 'capability-statement' };
	}
	return { value: configured ?? '', source: 'config' };
}

/**
 * True when the statement declares the operation the run is configured to use: `$cql` is a
 * system-level operation, `$evaluate` a `Library` operation. Returns undefined when the statement
 * declares no operations at all, which is not the same as declaring the operation missing — a
 * caller should not treat an uninformative statement as a failure.
 */
export function declaresOperation(
	capabilityStatement: any,
	cqlOperation: string
): boolean | undefined {
	if (capabilityStatement === null || typeof capabilityStatement !== 'object') {
		return undefined;
	}
	const restEntries = Array.isArray(capabilityStatement.rest) ? capabilityStatement.rest : [];

	const systemOperations: string[] = [];
	const libraryOperations: string[] = [];
	for (const entry of restEntries) {
		for (const operation of Array.isArray(entry?.operation) ? entry.operation : []) {
			if (typeof operation?.name === 'string') systemOperations.push(operation.name);
		}
		for (const resource of Array.isArray(entry?.resource) ? entry.resource : []) {
			if (resource?.type !== 'Library') continue;
			for (const operation of Array.isArray(resource.operation) ? resource.operation : []) {
				if (typeof operation?.name === 'string') libraryOperations.push(operation.name);
			}
		}
	}

	if (systemOperations.length === 0 && libraryOperations.length === 0) {
		return undefined;
	}

	// Operation names are declared without the leading `$`.
	const wanted = cqlOperation.replace(/^\$/, '');
	return wanted === 'evaluate'
		? libraryOperations.includes('evaluate')
		: systemOperations.includes(wanted);
}
