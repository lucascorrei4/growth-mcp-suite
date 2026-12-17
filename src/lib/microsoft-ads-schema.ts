export type MicrosoftAdsEnvironment = 'sandbox' | 'production';
export type MicrosoftAdsMatchType = 'Exact' | 'Phrase' | 'Broad';

export interface MicrosoftAdsConfig {
  clientId?: string;
  clientSecret?: string;
  developerToken?: string;
  refreshToken?: string;
  customerId?: string;
  accountId?: string;
  environment: MicrosoftAdsEnvironment;
}

export interface CreateSearchCampaignInput {
  name: string;
  dailyBudget: number;
  maxCpc?: number;
  timeZone?: string;
  languages?: string[];
  accountId?: string;
  maxBudgetCap?: number;
  allowCapOverride?: boolean;
}

export interface CreateAdGroupInput {
  name: string;
  cpcBid?: number;
  language?: string;
}

export interface KeywordInput {
  text: string;
  matchType: MicrosoftAdsMatchType;
  bid?: number;
}

export interface ResponsiveSearchAdInput {
  headlines: string[];
  descriptions: string[];
  finalUrl: string;
  path1?: string;
  path2?: string;
}

export interface SitelinkExtensionInput {
  linkText: string;
  finalUrl: string;
  description1?: string;
  description2?: string;
}

export interface SearchCampaignBundleInput {
  campaignName: string;
  adGroupName: string;
  dailyBudget: number;
  maxCpc: number;
  timeZone?: string;
  language?: string;
  locationIds?: number[];
  peopleInOnly?: boolean;
  keywords: KeywordInput[];
  negativeKeywords: string[];
  ad: ResponsiveSearchAdInput;
  sitelinks?: SitelinkExtensionInput[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export const DEFAULT_COMMERCIAL_INTENT_BLOCKLIST: readonly string[] = [
  'price',
  'pricing',
  'cost',
  'quote',
  'estimate',
  'buy',
  'hire',
  'pricing plans',
];

const DASH_REGEX = /[\u2014\u2013]/;

export function containsEditorialDash(text: string): boolean {
  return DASH_REGEX.test(text);
}

/**
 * Validates Microsoft Advertising Responsive Search Ad limits:
 * 3..15 headlines (<= 30 chars), 2..4 descriptions (<= 90 chars),
 * HTTPS finalUrl, and zero em/en-dashes.
 */
export function validateRsa(ad: ResponsiveSearchAdInput): ValidationResult {
  const errors: string[] = [];

  if (!ad.finalUrl || !ad.finalUrl.startsWith('https://')) {
    errors.push(`Invalid finalUrl (requires https://): "${ad.finalUrl || ''}"`);
  }
  if (ad.finalUrl && ad.finalUrl.includes('utm_source_template')) {
    errors.push('finalUrl must not contain unexpanded utm_source_template.');
  }

  if (!Array.isArray(ad.headlines) || ad.headlines.length < 3 || ad.headlines.length > 15) {
    errors.push(`Headlines must contain 3 to 15 items (got ${ad.headlines?.length ?? 0}).`);
  } else {
    ad.headlines.forEach((h, idx) => {
      const clean = h.trim();
      if (!clean) errors.push(`Headline #${idx + 1} is empty.`);
      if (clean.length > 30) {
        errors.push(`Headline #${idx + 1} exceeds 30 chars (${clean.length}): "${clean}"`);
      }
      if (containsEditorialDash(clean)) {
        errors.push(`Headline #${idx + 1} contains forbidden em/en-dash: "${clean}"`);
      }
    });
  }

  if (!Array.isArray(ad.descriptions) || ad.descriptions.length < 2 || ad.descriptions.length > 4) {
    errors.push(`Descriptions must contain 2 to 4 items (got ${ad.descriptions?.length ?? 0}).`);
  } else {
    ad.descriptions.forEach((d, idx) => {
      const clean = d.trim();
      if (!clean) errors.push(`Description #${idx + 1} is empty.`);
      if (clean.length > 90) {
        errors.push(`Description #${idx + 1} exceeds 90 chars (${clean.length}): "${clean}"`);
      }
      if (containsEditorialDash(clean)) {
        errors.push(`Description #${idx + 1} contains forbidden em/en-dash: "${clean}"`);
      }
    });
  }

  if (ad.path1 && ad.path1.length > 15) {
    errors.push(`Path1 exceeds 15 chars (${ad.path1.length}): "${ad.path1}"`);
  }
  if (ad.path2 && ad.path2.length > 15) {
    errors.push(`Path2 exceeds 15 chars (${ad.path2.length}): "${ad.path2}"`);
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Blocks accidental addition of high-intent commercial keywords as negative keywords.
 */
export function validateNegativeKeywords(
  terms: string[],
  customBlocklist: readonly string[] = DEFAULT_COMMERCIAL_INTENT_BLOCKLIST,
): ValidationResult {
  const errors: string[] = [];
  for (const raw of terms) {
    const clean = raw.trim().toLowerCase();
    if (!clean) {
      errors.push('Empty negative keyword found.');
      continue;
    }
    for (const blocked of customBlocklist) {
      if (clean === blocked || clean.includes(blocked)) {
        errors.push(`Negative keyword blocked to protect commercial intent ("${blocked}"): "${raw}"`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Enforces a daily budget safety cap (default 50/day) unless explicitly overridden.
 */
export function enforceDailyBudgetCap(
  dailyBudget: number,
  maxCap = 50,
  allowCapOverride = false,
): void {
  if (!Number.isFinite(dailyBudget) || dailyBudget <= 0) {
    throw new Error(`Invalid daily budget: ${dailyBudget}`);
  }
  if (!allowCapOverride && dailyBudget > maxCap) {
    throw new Error(
      `Daily budget ${dailyBudget.toFixed(2)} exceeds safety cap of ${maxCap.toFixed(2)}/day.`,
    );
  }
}

function csvEscape(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const EDITOR_HEADERS = [
  'Type',
  'Status',
  'Campaign',
  'Campaign Type',
  'Budget',
  'Budget Type',
  'Bid Strategy Type',
  'Bid Strategy MaxCpc',
  'Time Zone',
  'Ad Group',
  'Language',
  'Keyword',
  'Match Type',
  'Headline 1',
  'Headline 2',
  'Headline 3',
  'Headline 4',
  'Headline 5',
  'Description 1',
  'Description 2',
  'Description 3',
  'Path 1',
  'Path 2',
  'Final Url',
  'Sitelink Extension Link Text',
  'Sitelink Extension Description 1',
  'Sitelink Extension Description 2',
] as const;

function makeEditorRow(
  fields: Partial<Record<(typeof EDITOR_HEADERS)[number], string | number>>,
): string {
  return EDITOR_HEADERS.map((col) => csvEscape(fields[col])).join(',');
}

/**
 * Generates a UTF-8 CSV structured for Microsoft Advertising Editor import.
 * All campaigns are created with Status = Paused by default.
 */
export function buildMicrosoftAdsEditorCsv(bundles: SearchCampaignBundleInput[]): string {
  const lines: string[] = [EDITOR_HEADERS.join(',')];

  for (const bundle of bundles) {
    const rsaCheck = validateRsa(bundle.ad);
    if (!rsaCheck.ok) {
      throw new Error(`Invalid RSA in "${bundle.campaignName}": ${rsaCheck.errors.join(' | ')}`);
    }
    const negCheck = validateNegativeKeywords(bundle.negativeKeywords);
    if (!negCheck.ok) {
      throw new Error(
        `Invalid negative keyword in "${bundle.campaignName}": ${negCheck.errors.join(' | ')}`,
      );
    }
    enforceDailyBudgetCap(bundle.dailyBudget);

    const timeZone = bundle.timeZone || 'PacificTimeUSCanadaTijuana';
    const language = bundle.language || 'English';

    lines.push(
      makeEditorRow({
        Type: 'Campaign',
        Status: 'Paused',
        Campaign: bundle.campaignName,
        'Campaign Type': 'Search',
        Budget: bundle.dailyBudget.toFixed(2),
        'Budget Type': 'DailyBudgetStandard',
        'Bid Strategy Type': 'MaxClicks',
        'Bid Strategy MaxCpc': bundle.maxCpc.toFixed(2),
        'Time Zone': timeZone,
      }),
    );

    lines.push(
      makeEditorRow({
        Type: 'Ad Group',
        Status: 'Active',
        Campaign: bundle.campaignName,
        'Ad Group': bundle.adGroupName,
        Language: language,
      }),
    );

    for (const kw of bundle.keywords) {
      lines.push(
        makeEditorRow({
          Type: 'Keyword',
          Status: 'Active',
          Campaign: bundle.campaignName,
          'Ad Group': bundle.adGroupName,
          Keyword: kw.text,
          'Match Type': kw.matchType,
        }),
      );
    }

    lines.push(
      makeEditorRow({
        Type: 'Responsive Search Ad',
        Status: 'Active',
        Campaign: bundle.campaignName,
        'Ad Group': bundle.adGroupName,
        'Headline 1': bundle.ad.headlines[0],
        'Headline 2': bundle.ad.headlines[1],
        'Headline 3': bundle.ad.headlines[2],
        'Headline 4': bundle.ad.headlines[3],
        'Headline 5': bundle.ad.headlines[4],
        'Description 1': bundle.ad.descriptions[0],
        'Description 2': bundle.ad.descriptions[1],
        'Description 3': bundle.ad.descriptions[2],
        'Path 1': bundle.ad.path1,
        'Path 2': bundle.ad.path2,
        'Final Url': bundle.ad.finalUrl,
      }),
    );

    for (const neg of bundle.negativeKeywords) {
      lines.push(
        makeEditorRow({
          Type: 'Campaign Negative Keyword',
          Status: 'Active',
          Campaign: bundle.campaignName,
          Keyword: neg,
          'Match Type': 'Negative Phrase',
        }),
      );
    }

    for (const sl of bundle.sitelinks || []) {
      lines.push(
        makeEditorRow({
          Type: 'Sitelink Ad Extension',
          Status: 'Active',
          Campaign: bundle.campaignName,
          'Sitelink Extension Link Text': sl.linkText,
          'Sitelink Extension Description 1': sl.description1,
          'Sitelink Extension Description 2': sl.description2,
          'Final Url': sl.finalUrl,
        }),
      );
    }
  }

  return `${lines.join('\r\n')}\r\n`;
}
