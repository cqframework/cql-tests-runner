# cql-tests-runner

[![Website](https://shields.foundry.hl7.org/website?url=https%3A%2F%2Fcql-tests-runner.quality.hl7.org&logo=fireship&label=try%20it%20now)](https://cql-tests-runner.quality.hl7.org)
[![GitHub contributors](https://shields.foundry.hl7.org/github/contributors/cqframework/cql-tests-runner?logo=github)](https://github.com/cqframework/cql-tests-runner/graphs/contributors)
[![GitHub last commit](https://shields.foundry.hl7.org/github/last-commit/cqframework/cql-tests-runner?logo=github)](https://github.com/cqframework/cql-tests-runner/graphs/commit-activity)
[![GitHub top language](https://shields.foundry.hl7.org/github/languages/top/cqframework/cql-tests-runner?logo=github)](https://github.com/cqframework/cql-tests-runner)
[![Docker automated build](https://shields.foundry.hl7.org/docker/automated/hlseven/quality-cql-tests-runner?logo=docker)](https://hub.docker.com/r/hlseven/quality-cql-tests-runner)
[![Docker pulls](https://shields.foundry.hl7.org/docker/pulls/hlseven/quality-cql-tests-runner?logo=docker)](https://hub.docker.com/r/hlseven/quality-cql-tests-runner)
[![Docker image size](https://shields.foundry.hl7.org/docker/image-size/hlseven/quality-cql-tests-runner?logo=docker)](https://hub.docker.com/r/hlseven/quality-cql-tests-runner)


Test Runner for the [CQL Tests](https://github.com/cqframework/cql-tests) repository. This node application allows you to run the tests in the CQL Tests repository against a server of your choice using the [$cql](https://hl7.org/fhir/uv/cql/OperationDefinition-cql-cql.html) operation. The runner in its current state uses only this operation, and there is no expectation of any other FHIR server capability made by this runner. Additional capabilities may be required in the future as we expand the runner to support full Library/$evaluate as well. None of the tests in the repository have any expectation of being able to access data (i.e. the tests have no retrieve expressions).

The application runs all the tests in the repository and outputs the results as a JSON file in the `results` directory. If the output directory does not exist, it will be created.

Results output from running these tests can be posted to the [CQL Tests Results](https://github.com/cqframework/cql-tests-results) repository.

## Setting up the Environment

This application requires Node v25 and makes use of the [Axios](https://axios-http.com/docs/intro) framework for HTTP request/response processing. [Node Download](https://nodejs.org/en/download)

Install application dependencies using

```sh
npm install
```

### CQL Tests Submodule

The cql-tests folder has been added as a submodule. After pulling, you'll find a cql-tests folder inside cql-tests-runner. However, when you peek inside that folder, depending on your Git version, you might see nothing. Newer versions of Git will handle this automatically, but older versions may require you to explicitly instruct Git to download the contents of cql-tests.

```bash
git submodule update --init --recursive
```

### Configuration Settings

Configuration settings are set in a JSON configuration file. The file `conf/localhost.json` provides a sample configuration.

The authoritative definition of the configuration is the JSON Schema at
[`assets/schema/cql-test-configuration.schema.json`](assets/schema/cql-test-configuration.schema.json).
Configuration files are validated against it at load time, and it is also served over MCP as the
`cql-test-configuration-schema` resource. The reference table below explains what each setting
actually does; the schema is the place to look for the exact types and required fields.

```json
{
  "FhirServer": {
    "BaseUrl": "https://fhirServerBaseUrl",
    "CqlOperation": "$cql"
  },
  "Build": {
    "CqlFileVersion": "1.0.0",
    "CqlOutputPath": "./cql",
    "CqlVersion": "1.5",
    "testsRunDescription": "Local host test run",
    "cqlTranslator": "Java CQFramework Translator",
    "cqlTranslatorVersion": "Unknown",
    "cqlEngine": "Java CQFramework Engine",
    "cqlEngineVersion": "4.1.0"
  },
  "Tests": {
    "ResultsPath": "./results",
    "SkipList": []
  },
  "Debug": {
    "QuickTest": true
  }
}
```

#### Configuration Reference

`FhirServer` — where and how tests are evaluated.

| Setting | Required | Default | What it does |
| --- | --- | --- | --- |
| `BaseUrl` | yes | `https://cloud.alphora.com/sandbox/r4/cds/fhir` | Base URL of the FHIR server under test. A trailing slash is stripped on load. Combined with `CqlOperation` to form the request URL: `<BaseUrl>/$cql` or `<BaseUrl>/Library/$evaluate`. |
| `CqlOperation` | yes | `$cql` | Which operation evaluates the tests. One of `$cql` (system-level) or `$evaluate` (`Library/$evaluate`). |
| `ogBaseUrl` | no | — | Accepted by the schema and set in `conf/smile-cdr-local.json`, but **not read by any code**. Retained for backward compatibility; setting it has no effect. |

`Build` — CQL generation settings, plus provenance recorded in the results report.

| Setting | Required | Default | What it does |
| --- | --- | --- | --- |
| `CqlFileVersion` | yes | `1.0.0` | The version literal written into the `library` declaration of each `.cql` file produced by the `build-cql` command — `CqlFileVersion: "1.0.0"` yields `library CqlAggregateTest version '1.0.0'`. Use plain semantic versioning. With `CqlOperation: "$evaluate"`, the runner also requests each generated library by this version (`.../Library/CqlAggregateTest|1.0.0`), so it must match the version of the libraries loaded on the server — rebuild and reload them after changing it. It has no effect with `$cql`, and is unrelated to the CQL language version (see `CqlVersion`). |
| `CqlOutputPath` | yes | `./cql` | Directory `build-cql` writes generated `.cql` files to. The `build-cql` CLI output argument takes precedence. |
| `CqlVersion` | no | `1.5` | The CQL language version the target engine implements. Drives version gating: tests carrying a `version`/`versionTo` outside this are skipped rather than run (for example the CQL 2.0 `Slice` tests are skipped against a 1.5 engine). Taken from the server instead when its `CapabilityStatement` declares a supported CQL version — see [Engine and version reporting](#engine-and-version-reporting). |
| `testsRunDescription` | no | — (see note) | Free-text label for the run, copied into the results report. |
| `cqlTranslator` | no | `Unknown` (see note) | Name of the translator under test. Recorded in the results report only. |
| `cqlTranslatorVersion` | no | `Unknown` (see note) | Version of the translator. Recorded in the results report only. |
| `cqlEngine` | no | `Unknown` (see note) | Name of the engine under test. Recorded in the results report only. |
| `cqlEngineVersion` | no | `Unknown` (see note) | Version of the engine. Recorded in the results report only. |
| `CapabilityVersionExtensions` | no | — | Extension urls under which the target server publishes the values above, so they can be read from its `CapabilityStatement` instead of taken from here. `cqlVersion` defaults to the registered `cqf-supportedCqlVersion`; the other four have no registered extension and are read only if configured — see [Engine and version reporting](#engine-and-version-reporting). |

Note: the defaults above apply to the CLI. When a configuration is submitted through the server or MCP endpoints, `testsRunDescription`, `cqlTranslator`, `cqlTranslatorVersion`, `cqlEngine` and `cqlEngineVersion` default to `No configuration provided` instead.

##### Engine and version reporting

At the start of a run the runner reads the target server's `CapabilityStatement` from
`{BaseUrl}/metadata`. Where the server declares a value about its own CQL implementation, that is
preferred; anything it does not declare falls back to the configuration file. Which source was used
is logged.

`CqlVersion` is the one with behavioural consequence — it drives version gating. The other four
(`cqlTranslator`, `cqlTranslatorVersion`, `cqlEngine`, `cqlEngineVersion`) are provenance recorded
in the results report. A wrong configured value is not detected, so keep them accurate for the
server you are pointing at.

**CQL version.** The Using CQL with FHIR IG's
[CQL CapabilityStatement profile](https://hl7.org/fhir/uv/cql/StructureDefinition-cql-capabilitystatement.html)
declares the supported CQL versions with the
[`cqf-supportedCqlVersion`](https://hl7.org/fhir/extensions/StructureDefinition-cqf-supportedCqlVersion.html)
extension on `CapabilityStatement.rest` (a `valueString`, repeated once per version, for example
`"1.5"` or `"1.5.3"`). The runner reads it with no configuration. If several versions are declared,
tests are gated at the highest. If it differs from a configured `CqlVersion`, the server's value is
used and a warning is logged.

**Engine and translator.** No extension is registered for the engine or translator name or
version, so the runner guesses at none. For a server that publishes them under its own extensions,
point `Build.CapabilityVersionExtensions` at those urls:

```jsonc
"Build": {
  "CqlVersion": "1.5",
  "cqlEngineVersion": "5.8.0",
  // Only needed for a server that publishes these; omit it otherwise.
  "CapabilityVersionExtensions": {
    "cqlEngineVersion": "http://example.org/fhir/StructureDefinition/our-engine-version"
  }
}
```

Each key is optional, and any of `cqlVersion`, `cqlEngine`, `cqlEngineVersion`, `cqlTranslator` and
`cqlTranslatorVersion` may be given a url (a `cqlVersion` url replaces `cqf-supportedCqlVersion`).
A url is looked for on the `rest` entry and on the `CapabilityStatement` itself, taking
`valueString` or `valueCode`.

**In practice, expect the fallback.** HAPI FHIR 9.0.0 declares none of these; it reports only

```json
{ "fhirVersion": "4.0.1",
  "software": { "name": "HAPI FHIR Server", "version": "9.0.0" } }
```

and the run logs

```
The server declares no CQL version (cqf-supportedCqlVersion) or configured version extension; using the configured values.
```

`software.name`/`software.version` are reported separately as **FHIR server** provenance and are
deliberately never used as the CQL engine's identity: the FHIR server (HAPI 9.0.0) is a different
product from the CQL engine it hosts. Substituting one for the other would record a wrong engine
version and, if applied to `CqlVersion`, change which tests are gated.

What a `CapabilityStatement` *does* declare reliably is which operations a server supports, so the
runner also checks that the configured `CqlOperation` is advertised — the system-level `$cql`
operation, or `$evaluate` on the `Library` resource — and warns before running roughly 1800 tests
against a server that does not offer it. A server that cannot be reached, or that declares no
operations at all, is not treated as a failure: the run proceeds on the configured values.

`Tests` — which tests run and where results land.

| Setting | Required | Default | What it does |
| --- | --- | --- | --- |
| `ResultsPath` | yes | `./results` | Directory the results JSON is written to. The CLI output argument takes precedence. |
| `SkipList` | yes | `[]` | Tests to skip, each `{ testsName, groupName?, testName?, reason }`. An entry can name a whole test file, a group or a single test. Skipped tests appear in the results with status `skip` and the given reason. See below. |
| `OnlyList` | no | `[]` | If non-empty, only these tests run and all others are skipped, each `{ testsName, groupName?, testName? }`. An entry can name a whole test file, a group or a single test. See below. |

`Debug` — development aids.

| Setting | Required | Default | What it does |
| --- | --- | --- | --- |
| `QuickTest` | yes | `false` | Smoke-test mode. When `true`, loading stops after the **first group of the first test file**, so only a handful of tests run. Use it to check connectivity to a server, not to assess conformance. Equivalent to the `--quick` CLI flag. |

To skip tests, add entries to the `SkipList` with a `testsName` and a `reason`. An entry with only `testsName` skips the whole test file; add `groupName` to skip one group, and `testName` as well to skip one test. When more than one entry matches a test, the most specific one's `reason` is reported.

```jsonc
{
  "FhirServer": {/* omitted */},
  "Build": {/* omitted */},
  "Tests": {
    "ResultsPath": "./results",
    "SkipList": [
      {
        "testsName": "CqlAggregateTest",
        "groupName": "AggregateTests",
        "testName": "RolledOutIntervals",
        "reason": "Skips a single test"
      },
      {
        "testsName": "CqlTypesTest",
        "reason": "Skips every test in the file"
      },
      {
        "testsName": "CqlListOperatorsTest",
        "groupName": "ProperContains",
        "reason": "Skips every test in the group"
      },
      // add more tests to skip as necessary...
    ]
  },
  "Debug": {/* ommitted */}
}
```

To run only a specified set of tests (and skip all others), add entries to the `OnlyList`. As with the `SkipList`, `testsName` alone selects a whole file, adding `groupName` selects a group, and adding `testName` selects one test.

```jsonc
{
  "FhirServer": {/* omitted */},
  "Build": {/* omitted */},
  "Tests": {
    "ResultsPath": "./results",
    "SkipList": [],
    "OnlyList": [
      {
        "testsName": "CqlAggregateTest",
        "groupName": "AggregateTests",
        "testName": "RolledOutIntervals"
      },
      // add more tests to only run as necessary...
    ]
  },
  "Debug": {/* ommitted */}
}
```

Create your own configuration file and reference it when running the commands. You can use `conf/localhost.json` as a template for a new configuration with your own settings.

### Evaluation timestamp and timezone offset

CQL evaluates every request against an _evaluation request timestamp_: `Now()`, `Today()` and `TimeOfDay()` return it, and a DateTime written without a timezone offset (such as `@2012-04-01T00:00`) takes its offset. The runner sets this timestamp for every test instead of leaving it to the server's clock and zone:

- By default, a test is evaluated at the start of the run, **in UTC**.
- A test can fix the timestamp with an `evaluationDateTime` attribute, or only its offset with an `evaluationTimezoneOffset` attribute ([cql-tests#28](https://github.com/cqframework/cql-tests/issues/28)). Offsets may be written `Z`, `±HH:MM`, or in CQL's decimal hours (`-6.0`). Specifying both is an error, because an `evaluationDateTime` already carries its offset.

```xml
<test name="NowIsTheRequestTimestamp" evaluationDateTime="2014-01-01T00:00:00.000Z">
  <expression>Now()</expression>
  <output>@2014-01-01T00:00:00.000Z</output>
</test>
```

The timestamp is sent both as the `timestamp` input parameter of `$cql` and `Library/$evaluate`, as defined in [Using CQL With FHIR](https://build.fhir.org/ig/HL7/cql-ig/), and as the `Timezone` client-timezone header ([FHIR HTTP: Client Timezone](https://hl7.org/fhir/R5/http.html#timezones)). A server that supports neither ignores them.

At the start of each run the runner checks whether the server acts on each mechanism, and logs the answer. The results file records it under `evaluationRequest`, and records each test's timestamp as `evaluationTimestamp`. Against a server that honours neither, DateTime results are computed in the server's own timezone, whatever the test requested.

#### How DateTime results are compared

Two DateTimes are equal when they have the same precision, the same offset and the same wall-clock time. `Z` and `+00:00` are the same offset, so `@2005-05-10T10:20:30Z` equals `@2005-05-10T10:20:30+00:00`. The offset is part of the value an engine returns, so `@2005-05-10T16:20:30Z` does not equal `@2005-05-10T10:20:30-06:00`, even though they are the same instant. Values at different precisions are never equal.

A DateTime written without an offset, as most expected outputs are, is read at the offset the evaluation actually ran at:

- If the server honours the timestamp or the `Timezone` header, that is the test's requested offset (UTC by default).
- If it honours neither, a test that sets no timing of its own is compared at the server's own offset, which the start-of-run check observes and records as `evaluationRequest.serverTimezoneOffset`. The runner chose UTC for that test, and the engine evaluated in its own offset instead, so the expected value is judged against the evaluation that produced the result.
- A test that sets `evaluationDateTime` or `evaluationTimezoneOffset` is always compared at the offset it asked for. If the server ignored it, the test fails.

A result carrying the `time-hasOffset` extension set to `false` ([Using CQL With FHIR](https://build.fhir.org/ig/HL7/cql-ig/)) is treated as having no offset: FHIR requires an offset on a `dateTime` with a time, so the extension marks it as an artifact of the representation.

### Running the tests

The CLI now requires a configuration file path as an argument. Run the tests with the following commands:

#

### Running from Source Code

To run the application directly from source:

```bash
# Install dependencies
npm install

# Initialize the cql-tests submodule
git submodule update --init --recursive

# Run commands directly from TypeScript source
npx tsx src/bin/cql-tests.ts run-tests conf/development.json ./results # Run CQL tests
npx tsx src/bin/cql-tests.ts run-tests conf/development.json ./results --quick # Run with quick test mode enabled
npx tsx src/bin/cql-tests.ts server                               # Run in server API mode
npx tsx src/bin/cql-tests.ts help                               # Hetailed command help

npx tsx src/bin/cql-tests.ts build-cql conf/development.json ./cql    # Unused legacy tool

```

### Running from Pre-Built OCI/Docker Image

The application is available as the pre-built image tag `hlseven/quality-cql-tests-runner:latest`.

#### Using the Docker Image

By default, the image runs the CLI. When you bind in any local directories (such as configuration and results directories) you may use it as you would any other command line utility.

```bash
# Run CQL tests with a configuration file
docker run --rm -v $(pwd)/conf:/app/conf -v $(pwd)/results:/app/results \
  hlseven/quality-cql-tests-runner:latest run-tests conf/localhost.json ./results

# Run CQL tests with quick test mode enabled
docker run --rm -v $(pwd)/conf:/app/conf -v $(pwd)/results:/app/results \
  hlseven/quality-cql-tests-runner:latest run-tests conf/localhost.json ./results --quick

# Build CQL libraries (Unused)
docker run --rm -v $(pwd)/conf:/app/conf -v $(pwd)/cql:/app/cql \
  hlseven/quality-cql-tests-runner:latest build-cql conf/localhost.json ./cql

# Start in REST server mode listening on port 3000.
docker run --rm -p 3000:3000 -v $(pwd)/conf:/app/conf \
  hlseven/quality-cql-tests-runner:latest server

# Using host networking to test against a server running on the host machine
docker run --rm --network host -v $(pwd)/conf:/app/conf -v $(pwd)/results:/app/results \
  hlseven/quality-cql-tests-runner:latest run-tests conf/localhost.json ./results
```

#### Building the Docker Image

```bash
# Build the Docker image locally
docker build -t cql-tests-runner .

# Build multi-platform image for distribution
docker buildx build --platform linux/arm64,linux/amd64 -t hlseven/quality-cql-tests-runner:latest .

# Run with built image
docker run --rm -v $(pwd)/conf:/app/conf -v $(pwd)/results:/app/results hlseven/quality-cql-tests-runner:latest run-tests conf/localhost.json ./results

# Using host networking with built image
docker run --rm --network host -v $(pwd)/conf:/app/conf -v $(pwd)/results:/app/results hlseven/quality-cql-tests-runner:latest run-tests conf/localhost.json ./results
```

#### Environment Variable Overrides

You can still override specific settings using environment variables:

```sh
export SERVER_BASE_URL=http://fhirServerBaseEndpoint
export CQL_OPERATION=$cql
export CQL_TESTS_PATH=cql-tests/tests/cql
```

Every environment variable below takes precedence over the corresponding value in the
configuration file. An unset or empty variable falls back to the file, and then to the default listed in
the [Configuration Reference](#configuration-reference).

| Environment variable | Overrides |
| --- | --- |
| `SERVER_BASE_URL` | `FhirServer.BaseUrl` |
| `CQL_OPERATION` | `FhirServer.CqlOperation` |
| `CQL_FILE_VERSION` | `Build.CqlFileVersion` |
| `CQL_OUTPUT_PATH` | `Build.CqlOutputPath` |
| `CQL_VERSION` | `Build.CqlVersion` |
| `TESTS_RUN_DESCRIPTION` | `Build.testsRunDescription` |
| `CQL_TRANSLATOR` | `Build.cqlTranslator` |
| `CQL_TRANSLATOR_VERSION` | `Build.cqlTranslatorVersion` |
| `CQL_ENGINE` | `Build.cqlEngine` |
| `CQL_ENGINE_VERSION` | `Build.cqlEngineVersion` |
| `RESULTS_PATH` | `Tests.ResultsPath` |
| `SKIP_LIST` | `Tests.SkipList` — a JSON array string. If it fails to parse or is not an array, a warning is logged and the value in the configuration file is used. |
| `ONLY_LIST` | `Tests.OnlyList` — a JSON array string, same parse-failure behaviour as `SKIP_LIST`. |
| `QUICK_TEST` | `Debug.QuickTest` — only the exact string `true` enables it; any other value is `false`. |

There is no environment variable for `FhirServer.ogBaseUrl`, which is unused (see the
[Configuration Reference](#configuration-reference)).

`CQL_TESTS_PATH` is separate from the configuration file — it is read directly by the test loader
and has no configuration-file equivalent. It sets the directory the loader reads test XML from,
defaulting to `cql-tests/tests/cql`. Point it at another directory in the `cql-tests` submodule —
for example `cql-tests/tests/connectathonTests` — to run a different suite without editing a
configuration file.

### Development Environment

If using vscode for development, below are some examples for running the tests with configuration files:

```json
{
  "type": "node",
  "request": "launch",
  "name": "Launch Build Command",
  "skipFiles": ["<node_internals>/**"],
  "program": "${workspaceFolder}/src/bin/cql-tests.ts",
  "args": ["build-cql", "conf/localhost.json"],
  "runtimeArgs": ["--import", "tsx"]
},
{
  "type": "node",
  "request": "launch",
  "name": "Launch Run Command",
  "skipFiles": ["<node_internals>/**"],
  "program": "${workspaceFolder}/src/bin/cql-tests.ts",
  "args": ["run-tests", "conf/localhost.json"],
  "runtimeArgs": ["--import", "tsx"],
  "env": {
    "SERVER_BASE_URL": "http://localhost:3000"
  }
}
```

### Server Command

The server command starts an HTTP server that provides a REST API for running CQL tests. This is mainly intended to be used by [CQL Tests UI](https://github.com/cqframework/cql-tests-ui)

#### Starting the Server

```bash
# Using tsx (development mode)
npx tsx src/bin/cql-tests.ts server

# Using Docker
docker run --rm -p 3000:3000 -v $(pwd)/conf:/app/conf \
  hlseven/quality-cql-tests-runner:latest server

# Using Docker with host networking
docker run --rm --network host -v $(pwd)/conf:/app/conf \
  hlseven/quality-cql-tests-runner:latest server
```

#### Using the Server API

The server provides the following endpoints:

- **GET /** - Server information and available endpoints
- **POST /** - Run CQL tests with configuration in request body (synchronous)
- **POST /jobs** - Create a new job to run CQL tests asynchronously
- **GET /jobs/:id** - Get job status and results by job ID
- **GET /health** - Health check endpoint

#### Asynchronous Job Processing

For long-running test suites, the server supports asynchronous job processing:

```bash
# Create a job (returns immediately with job ID)
curl -X POST http://localhost:3000/jobs \
  -H "Content-Type: application/json" \
  -d @conf/localhost.json

# Poll job status and results
curl http://localhost:3000/jobs/{job-id}
```

Jobs support progress tracking and can be polled for status updates. The original synchronous endpoint (`POST /`) remains available for quick tests.

#### Example Usage

```bash
# Start the server
npx tsx src/bin/cql-tests server --port 3000

# In another terminal, run tests via synchronous execution API
curl -X POST http://localhost:3000/ \
  -H "Content-Type: application/json" \
  -d @conf/localhost.json \
  -o results.json

# Check server health
curl http://localhost:3000/health
```

The server accepts a configuration object in the request body and returns the test results as JSON.

### MCP (Model Context Protocol) Support for AI and Agentic Clients

The server exposes MCP endpoints using Streamable HTTP transport, enabling AI agents to discover and interact with the CQL tests runner autonomously.

#### Using the MCP Inspector

To explore the MCP features of your running server, use the [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) with Streamable HTTP transport:

```bash
# Run the inspector
npx @modelcontextprotocol/inspector --server-url http://localhost:3000/mcp --transport http
```

Connection Type should be set to "Via Proxy".

The inspector provides an interactive UI to browse test resources, view schemas, and invoke tools for running tests and managing jobs.

### Unit Testing

Unit testing is implemented with [Vitest](https://vitest.dev/). _This is for only testing of the cql-test-runner logic, and not for testing FHIR operations._

Test cases are stored in the `test/` folder.

##### Executing Unit Tests

Unit tests can be run from the command line using the following

```bash
npm run unit-tests
```
### Test Flow

The test flow starts with a raw CQL expression defined in a test case. The cql-tests-runner sends this expression to the server via a $cql request, where the CQL Engine evaluates it.

The engine returns a result, which is serialized into a FHIR Parameters resource. CQL types are mapped to FHIR types (e.g., Interval → Range + cqf-cqlType).

Back in the runner, the result extractor converts the FHIR response into a JavaScript representation of the CQL value (the actual). In parallel, the expected value from the test is parsed by cvl into the same JS shape.

The runner then compares actual vs expected structurally (not as strings). If they match → PASS; otherwise → FAIL.

Key points

Use FHIR Range + cqf-cqlType for intervals.
Avoid string comparison; compare structured values.

Numeric intervals (`Interval<Integer>`, `Interval<Long>`, `Interval<Decimal>`) are mapped per [FHIR-56226](https://jira.hl7.org/browse/FHIR-56226): a FHIR `Range` whose boundaries are unity quantities (`code: "1"`, `system: http://unitsofmeasure.org`) carrying a [`quantity-precision`](http://hl7.org/fhir/StructureDefinition/quantity-precision) extension. Because `Range` cannot express open boundaries, an open boundary is sent as its closed equivalent at the stated precision (e.g., `Interval[1.0, 1.4)` becomes `Range [1.0, 1.3]` with precision 1). The runner identifies numeric intervals by the [`cqf-cqlType`](http://hl7.org/fhir/StructureDefinition/cqf-cqlType) extension on the returned parameter (e.g., `Interval<System.Decimal>`); a `Range` returned without it is treated as a quantity interval, so engines must declare the type for these tests to pass. Declared numeric intervals are extracted as plain numeric intervals and, when comparing, the runner normalizes open and closed boundary forms using the declared precision (falling back to the CQL defaults: step 1 for Integer/Long, 10^-8 for Decimal), so an expected `Interval[1.0, 1.4)` matches both `[1.0, 1.3]` at precision 1 and an open-boundary representation.

Time-bearing values (`DateTime`, `Time` and the boundaries of their intervals) may carry the [`time-precision`](http://hl7.org/fhir/StructureDefinition/time-precision) extension on the primitive element (`_valueDateTime`, `_valueTime`, `_start`, `_end`). FHIR `dateTime` and `time` require minutes and seconds once an hour is present, while CQL allows hour- and minute-precision values, so a conformant engine zero-pads the missing components and declares the real precision with that extension (`h`, `min`, `s` or `ms`). The runner drops the padded components again before comparing, so a `valueDateTime` of `2005-05-10T10:00:00Z` declared at `h` is read as `@2005-05-10T10Z`; any timezone offset is kept as sent.

```mermaid
flowchart LR
    %% Top row (left → right)
    A["Test case (raw CQL)"] --> B["cql-tests-runner"]
    B --> C["$cql request"]
    C --> D["CQL Engine"]

    %% Down from the rightmost node, then flow right → left
    D --> E["Response: CQL in Java"]
    E --> F["CQL in FHIR"]
    F --> G["Result Extractor Maps CQL in FHIR to CQL in JS"]
    G --> H["Actual (JS value)"]

    %% Continue back toward the left
    H --> I["Parse Expected (cvl) into CQL in JS"]
    I --> J["Compare (actual vs expected)"]

    %% Outcome
    J --> K{"Match?"}
    K -->|Yes| L["PASS"]
    K -->|No| M["FAIL"]

    %% Optional note nodes (visual hints)
    subgraph Notes
        N1["Interval should be mapped via FHIR Range + cqf-cqlType"]
        N2["Avoid string compare; compare structured values"]
    end

    %% Light connections for notes (no arrows affecting flow)
    D -.-> N1
    H -.-> N2
```

### Version Management

This repository uses simple [Github Flow](https://docs.github.com/en/get-started/using-github/github-flow) methodology to manage all changes.

The main branch is always the latest development version, with releases marked on demand.

While in development, the main branch will have a `-draft` appended to the version.

To release:

* Update the version in `package.json` to remove the `-draft` label
* Create a github release with a version tag `v[X.Y.Z]` (e.g. `v1.0.0`)
* Mark any issues fixed that were included in the release
* Update the version in `package.json` to the next version (incrementing at least the minor version), including the `-draft` label

