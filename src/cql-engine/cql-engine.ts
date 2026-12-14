import axios from 'axios';
import type { AxiosResponse } from 'axios';
import type { CQLEngineInfo } from '../models/results-types.js';
import type { EvaluationRequestSupport } from '../shared/evaluation-request-probe.js';

/**
 * Represents a CQL Engine.
 */
export class CQLEngine {
	/**
	 * List of supported CQL engine versions.
	 */
	static engineVersions: string[] = [
		'1.4',
		'1.5',
		'1.5.0',
		'1.5.1',
		'1.5.2',
		'1.5.3',
		'1.5.4',
		'1.5.5',
		'1.5.6',
		'1.5.7',
		'1.5.8',
		'1.5.9',
		'1.5.10',
		'1.5.N',
		'2.0.0',
		'2.1.0',
		'2.2.0',
		'2.3.0',
		'2.4.0'
	];

	/**
	 * List of supported CQL versions.
	 */
	static cqlVersion: string[] = ['1.0', '1.1', '1.2', '1.3', '1.4', '1.5'];

	private info: Partial<CQLEngineInfo> = {};
	private baseURL?: string;
	private metadata?: any;
	private description?: string;

	/**
	 * Whether the server acts on the evaluation request timestamp and timezone, as probed at the
	 * start of a run. Reported in the results alongside, not inside, the engine description.
	 */
	evaluationRequestSupport?: EvaluationRequestSupport;

  /**
   * Creates an instance of CQLEngine.
   * @param baseURL - The base URL for the CQL engine.
   * @param cqlPath - The path for the CQL engine (optional).
   * @param cqlTranslator - CQL translator name (optional, from config Build).
   * @param cqlTranslatorVersion - CQL translator version (optional).
   * @param cqlEngine - CQL engine name (optional).
   * @param cqlEngineVersion - CQL engine version (optional).
   */
  constructor(
    baseURL: string,
    cqlPath: string | null = null,
    cqlTranslator: string = '',
    cqlTranslatorVersion: string = '',
    cqlEngine: string = '',
    cqlEngineVersion: string = ''
  ) {
    this._prepareBaseURL(baseURL, cqlPath);
    this._setInformationFields(cqlTranslator, cqlTranslatorVersion, cqlEngine, cqlEngineVersion);
  }

	/**
	 * Prepares the base URL.
	 * @param baseURL - The base URL for the CQL engine.
	 * @param cqlPath - The path for the CQL engine (optional).
	 * @private
	 */
	private _prepareBaseURL(baseURL: string, cqlPath: string | null): void {
		if (baseURL) {
			// Remove trailing slash if it exists
			if (baseURL.endsWith('/')) {
				baseURL = baseURL.slice(0, -1);
			}

			if (baseURL.endsWith('/$cql')) {
				// If the path ends with '/$cql', set apiUrl and remove '/$cql' from baseURL
				this.info.apiUrl = baseURL;
				this.baseURL = baseURL.replace('/$cql', '');
			} else {
				this.baseURL = baseURL;
				if (cqlPath) {
					this.info.apiUrl = `${baseURL}/${cqlPath}`;
				} else {
					this.info.apiUrl = baseURL;
				}
			}
		} else {
			throw new Error(`API URL is missing !!`);
		}
	}

  private _setInformationFields(cqlTranslator: string, cqlTranslatorVersion: string,
                                     cqlEngine: string, cqlEngineVersion: string)
  {
    this.info.cqlTranslator = cqlTranslator;
    this.info.cqlTranslatorVersion = cqlTranslatorVersion;
    this.info.cqlEngine = cqlEngine;
    this.info.cqlEngineVersion =  cqlEngineVersion;
  }

  /**
   * Fetches the server's CapabilityStatement from `{baseURL}/metadata` and caches it.
   *
   * A server that cannot be queried is not an error: version reporting falls back to the
   * configured values, so the run proceeds with a warning rather than failing.
   *
   * @param force - Re-fetch even if a statement is already cached.
   * @returns The CapabilityStatement, or undefined when it could not be retrieved.
   */
  async fetch(force: boolean = false): Promise<any | undefined> {
    if (!this.baseURL) {
      return undefined;
    }
    if (this.metadata && !force) {
      return this.metadata;
    }
    try {
      const response: AxiosResponse = await axios.get(`${this.baseURL}/metadata`, {
        headers: { Accept: 'application/fhir+json, application/json' },
        timeout: 10000,
      });
      if (response?.data?.resourceType === 'CapabilityStatement') {
        this.metadata = response.data;
      } else if (response?.data) {
        console.warn(
          `Response from ${this.baseURL}/metadata is not a CapabilityStatement; ignoring it.`
        );
      }
    } catch (e: any) {
      console.warn(
        `Could not read the CapabilityStatement from ${this.baseURL}/metadata: ${e?.message ?? e}`
      );
    }
    return this.metadata;
  }

  /** The cached CapabilityStatement, if one has been fetched. */
  get capabilityStatement(): any | undefined {
    return this.metadata;
  }

	/**
	 * Sets the API URL.
	 * @param apiUrl - The API URL.
	 */
	set apiUrl(apiUrl: string) {
		this.info['apiUrl'] = apiUrl;
	}

	/**
	 * Gets the API URL.
	 * @returns The API URL.
	 */
	get apiUrl(): string | null {
		return this.info?.apiUrl ?? null;
	}

	/**
	 * Sets the CQL version.
	 * @param version - The CQL version.
	 */
	set cqlVersion(version: string) {
		this.info['cqlVersion'] = version;
	}

	/**
	 * Gets the CQL version.
	 * @returns The CQL version.
	 */
	get cqlVersion(): string | null {
		return this.info?.cqlVersion ?? null;
	}

	/**
	 * Sets the CQL translator.
	 * @param translator - The CQL translator.
	 */
	set cqlTranslator(translator: string) {
		this.info['cqlTranslator'] = translator ?? null;
	}

	/**
	 * Gets the CQL translator.
	 * @returns The CQL translator.
	 */
	get cqlTranslator(): string | null {
		return this.info?.cqlTranslator ?? null;
	}

	/**
	 * Sets the CQL translator version.
	 * @param version - The CQL translator version.
	 */
	set cqlTranslatorVersion(version: string) {
		this.info['cqlTranslatorVersion'] = version ?? null;
	}

	/**
	 * Gets the CQL translator version.
	 * @returns The CQL translator version.
	 */
	get cqlTranslatorVersion(): string | null {
		return this.info?.cqlTranslatorVersion ?? null;
	}

	/**
	 * Sets the CQL engine.
	 * @param engine - The CQL engine.
	 */
	set cqlEngine(engine: string) {
		this.info['cqlEngine'] = engine ?? null;
	}

	/**
	 * Gets the CQL engine.
	 * @returns The CQL engine.
	 */
	get cqlEngine(): string | null {
		return this.info?.cqlEngine ?? null;
	}

	/**
	 * Sets the CQL engine version.
	 * @param version - The CQL engine version.
	 */
	set cqlEngineVersion(version: string) {
		this.info['cqlEngineVersion'] = version ?? null;
	}

	/**
	 * Gets the CQL engine version.
	 * @returns The CQL engine version.
	 */
	get cqlEngineVersion(): string | null {
		return this.info?.cqlEngineVersion ?? null;
	}

	/**
	 * Converts the CQLEngine object to JSON.
	 * @returns The JSON representation of the CQLEngine object.
	 */
	toJSON(): CQLEngineInfo {
		// Ensure all required fields are present with defaults if missing
		return {
			apiUrl: this.info.apiUrl || '',
			description: this.info.description || '',
			cqlVersion: this.info.cqlVersion || '',
			cqlTranslator: this.info.cqlTranslator || '',
			cqlTranslatorVersion: this.info.cqlTranslatorVersion || '',
			cqlEngine: this.info.cqlEngine || '',
			cqlEngineVersion: this.info.cqlEngineVersion || '',
		};
	}

	/**
	 * Creates a CQLEngine instance from a JSON object.
	 * @param cqlInfo - The JSON object containing CQL information.
	 * @returns The CQLEngine instance.
	 */
	static fromJSON(cqlInfo: CQLEngineInfo): CQLEngine {
		const engine = new CQLEngine(cqlInfo.apiUrl || '', null,
			cqlInfo.cqlTranslator, cqlInfo.cqlTranslatorVersion,
			cqlInfo.cqlEngine, cqlInfo.cqlEngineVersion);
		if (cqlInfo?.cqlVersion) {
			engine.cqlVersion = cqlInfo.cqlVersion;
		}
		if (cqlInfo?.cqlTranslator) {
			engine.cqlTranslator = cqlInfo.cqlTranslator;
		}
		if (cqlInfo?.cqlTranslatorVersion) {
			engine.cqlTranslatorVersion = cqlInfo.cqlTranslatorVersion;
		}
		if (cqlInfo?.cqlEngine) {
			engine.cqlEngine = cqlInfo.cqlEngine;
		}
		if (cqlInfo?.cqlEngineVersion) {
			engine.cqlEngineVersion = cqlInfo.cqlEngineVersion;
		}
		return engine;
	}
}
