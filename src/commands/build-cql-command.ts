import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ConfigLoader } from '../conf/config-loader.js';
import type { SkipSelection } from '../conf/test-selection.js';
import { TestLoader } from '../loaders/test-loader.js';
import { generateEmptyResults } from '../shared/results-shared.js';
import { preventsTranslation } from '../shared/invalid-utils.js';

export class BuildCommand {
	async execute(options: any): Promise<void> {
		const config = new ConfigLoader(options.config);
		const outputPath = options.output || config.Build.CqlOutputPath;
		const tests = TestLoader.load();
		const quickTest = config.Debug.QuickTest;
		const skip = config.skipSelection();

		console.log('Building CQL libraries from test definitions...');

		const emptyResults = await generateEmptyResults(tests, quickTest);

		for (const testFile of emptyResults) {
			await this.generateLibrariesFromTests(testFile, skip, config, outputPath);
		}

		console.log('CQL library generation complete!');
	}

	private async generateLibrariesFromTests(
		group: any[],
		skip: SkipSelection,
		config: ConfigLoader,
		outputPath: string
	): Promise<void> {
		if (!group || group.length === 0) return;

		const cqlFileVersion = config.Build.CqlFileVersion;
		const cqlOutputPath = outputPath;

		let testsName = '';
		let body = '';

		for (const r of group) {
			if (!testsName) {
				testsName = r.testsName;
			}

			// Library-style tests carry their own complete CQL library and are sent to
			// Library/$evaluate as an inline FHIR Library resource, so they are neither wrapped
			// as a define here nor part of the generated library.
			if (r.library !== undefined) {
				continue;
			}

			// A define that cannot be translated would fail the whole generated library, so
			// expressions expected to produce a syntax or semantic error are left out.
			if (!preventsTranslation(r.invalid)) {
				const defineVal = `define "${r.groupName}.${r.testName}": ${r.expression}`;
				const key = `${r.testsName}-${r.groupName}-${r.testName}`;
				const skipReason = skip.reasonFor(r);
				let reason = '';

				if (r.testStatus === 'skip') {
					console.log(`Skipping ${key}`);
					reason = 'Skipped by cql-tests-runner';
				} else if (skipReason !== undefined) {
					console.log(`Skipping ${key}`);
					reason = skipReason;
				}

				if (reason) {
					body += `/* ${os.EOL} Skipped: ${reason} ${os.EOL} ${defineVal} ${os.EOL}*/${os.EOL}${os.EOL}`;
				} else {
					body += `${defineVal}${os.EOL}${os.EOL}`;
				}
			}
		}

		if (!testsName) return;

		body = `library ${testsName} version '${cqlFileVersion}'${os.EOL}${os.EOL}${body}`;

		if (!fs.existsSync(cqlOutputPath)) {
			fs.mkdirSync(cqlOutputPath, { recursive: true });
		}

		const fileName = `${testsName}.cql`;
		const filePath = path.join(cqlOutputPath, fileName);
		fs.writeFileSync(filePath, body);

		console.log(`Generated: ${filePath}`);
	}
}
