import {
  enforceDailyBudgetCap,
  validateNegativeKeywords,
  validateRsa,
  type CreateAdGroupInput,
  type CreateSearchCampaignInput,
  type KeywordInput,
  type MicrosoftAdsConfig,
  type MicrosoftAdsEnvironment,
  type ResponsiveSearchAdInput,
  type SearchCampaignBundleInput,
} from './microsoft-ads-schema';

const OAUTH_SCOPE = 'https://ads.microsoft.com/msads.manage offline_access';
const OAUTH_AUTHORIZE_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const OAUTH_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

function resolveBaseUrls(environment: MicrosoftAdsEnvironment) {
  if (environment === 'sandbox') {
    return {
      campaign: 'https://campaign.api.sandbox.bingads.microsoft.com/CampaignManagement/v13',
      customer: 'https://clientcenter.api.sandbox.bingads.microsoft.com/CustomerManagement/v13',
    };
  }
  return {
    campaign: 'https://campaign.api.bingads.microsoft.com/CampaignManagement/v13',
    customer: 'https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13',
  };
}

export function loadMicrosoftAdsConfigFromEnv(): MicrosoftAdsConfig {
  const rawEnv = (process.env.MICROSOFT_ADS_ENV || 'production').trim().toLowerCase();
  return {
    clientId: process.env.MICROSOFT_ADS_CLIENT_ID?.trim() || undefined,
    clientSecret: process.env.MICROSOFT_ADS_CLIENT_SECRET?.trim() || undefined,
    developerToken: process.env.MICROSOFT_ADS_DEVELOPER_TOKEN?.trim() || undefined,
    refreshToken: process.env.MICROSOFT_ADS_REFRESH_TOKEN?.trim() || undefined,
    customerId: process.env.MICROSOFT_ADS_CUSTOMER_ID?.trim() || undefined,
    accountId: process.env.MICROSOFT_ADS_ACCOUNT_ID?.trim() || undefined,
    environment: rawEnv === 'sandbox' ? 'sandbox' : 'production',
  };
}

export class MicrosoftAdsClient {
  private config: MicrosoftAdsConfig;
  private cachedAccessToken: string | null = null;
  private tokenExpiresAtMs = 0;

  constructor(config?: MicrosoftAdsConfig) {
    this.config = config ?? loadMicrosoftAdsConfigFromEnv();
  }

  getStatus() {
    return {
      environment: this.config.environment,
      hasClientId: Boolean(this.config.clientId),
      hasClientSecret: Boolean(this.config.clientSecret),
      hasDeveloperToken: Boolean(this.config.developerToken),
      hasRefreshToken: Boolean(this.config.refreshToken),
      hasCustomerId: Boolean(this.config.customerId),
      hasAccountId: Boolean(this.config.accountId),
      readyForWrite: Boolean(
        this.config.clientId &&
          this.config.developerToken &&
          this.config.refreshToken &&
          this.config.customerId &&
          this.config.accountId,
      ),
    };
  }

  buildOAuthAuthorizeUrl(redirectUri = 'http://localhost:8085/callback'): string {
    if (!this.config.clientId) {
      throw new Error('MICROSOFT_ADS_CLIENT_ID is not configured.');
    }
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: OAUTH_SCOPE,
      prompt: 'consent',
    });
    return `${OAUTH_AUTHORIZE_URL}?${params.toString()}`;
  }

  async exchangeAuthCodeForTokens(code: string, redirectUri = 'http://localhost:8085/callback') {
    if (!this.config.clientId) {
      throw new Error('MICROSOFT_ADS_CLIENT_ID is not configured.');
    }
    const body = new URLSearchParams({
      client_id: this.config.clientId,
      grant_type: 'authorization_code',
      code: code.trim(),
      redirect_uri: redirectUri,
      scope: OAUTH_SCOPE,
    });
    if (this.config.clientSecret) {
      body.set('client_secret', this.config.clientSecret);
    }

    const res = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(`OAuth code exchange failed (${res.status}): ${JSON.stringify(data)}`);
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      token_type: string;
    };
  }

  async getAccessToken(): Promise<string> {
    if (this.cachedAccessToken && Date.now() < this.tokenExpiresAtMs - 60_000) {
      return this.cachedAccessToken;
    }
    if (!this.config.clientId || !this.config.refreshToken) {
      throw new Error(
        'Incomplete OAuth credentials: configure MICROSOFT_ADS_CLIENT_ID and MICROSOFT_ADS_REFRESH_TOKEN.',
      );
    }

    const body = new URLSearchParams({
      client_id: this.config.clientId,
      grant_type: 'refresh_token',
      refresh_token: this.config.refreshToken,
      scope: OAUTH_SCOPE,
    });
    if (this.config.clientSecret) {
      body.set('client_secret', this.config.clientSecret);
    }

    const res = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!res.ok || !data?.access_token) {
      throw new Error(`Microsoft Ads token refresh failed (${res.status}): ${JSON.stringify(data)}`);
    }

    this.cachedAccessToken = data.access_token;
    this.tokenExpiresAtMs = Date.now() + Number(data.expires_in || 3600) * 1000;
    return data.access_token;
  }

  async request<T>(
    service: 'campaign' | 'customer',
    apiPath: string,
    method: 'POST' | 'PUT',
    body: unknown,
    overrides?: { accountId?: string; customerId?: string },
  ): Promise<T> {
    if (!this.config.developerToken) {
      throw new Error('MICROSOFT_ADS_DEVELOPER_TOKEN is not configured.');
    }
    const customerId = overrides?.customerId || this.config.customerId;
    const accountId = overrides?.accountId || this.config.accountId;
    if (!customerId) {
      throw new Error('MICROSOFT_ADS_CUSTOMER_ID is not configured.');
    }

    const accessToken = await this.getAccessToken();
    const bases = resolveBaseUrls(this.config.environment);
    const url = `${bases[service]}${apiPath}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      DeveloperToken: this.config.developerToken,
      CustomerId: customerId,
      'Content-Type': 'application/json',
    };
    if (accountId) {
      headers.CustomerAccountId = accountId;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      // Keep raw text for error reporting
    }
    if (!res.ok) {
      throw new Error(
        `Microsoft Ads API ${method} ${apiPath} failed (${res.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`,
      );
    }
    return parsed as T;
  }

  async listAccounts() {
    const userRes = await this.request<{ User?: { Id?: number; CustomerId?: number } }>(
      'customer',
      '/User/Query',
      'POST',
      { UserId: null },
    );
    const customerId = userRes?.User?.CustomerId || this.config.customerId;
    const accountsRes = await this.request<{ Accounts?: unknown[] }>(
      'customer',
      '/Accounts/Search',
      'POST',
      {
        Predicates: customerId
          ? [{ Field: 'ParentCustomerId', Operator: 'Equals', Value: String(customerId) }]
          : [],
        PageInfo: { Index: 0, Size: 100 },
      },
    );
    return { user: userRes?.User, accounts: accountsRes?.Accounts || [] };
  }

  async listCampaigns(accountId?: string) {
    const resolvedAccountId = Number(accountId || this.config.accountId);
    if (!resolvedAccountId) throw new Error('AccountId is required to list campaigns.');
    return this.request<{ Campaigns?: unknown[] }>(
      'campaign',
      '/Campaigns/QueryByAccountId',
      'POST',
      {
        AccountId: resolvedAccountId,
        CampaignType: 'Search',
      },
      { accountId: String(resolvedAccountId) },
    );
  }

  async listUetTags(accountId?: string) {
    const resolvedAccountId = accountId || this.config.accountId;
    return this.request<{ UetTags?: unknown[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/UetTags/QueryByIds',
      'POST',
      { TagIds: null },
      resolvedAccountId ? { accountId: String(resolvedAccountId) } : undefined,
    );
  }

  async createUetTag(name: string, description = 'Growth MCP UET Tag', accountId?: string) {
    const resolvedAccountId = accountId || this.config.accountId;
    return this.request<{ UetTags?: unknown[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/UetTags',
      'POST',
      {
        UetTags: [{ Name: name, Description: description }],
      },
      resolvedAccountId ? { accountId: String(resolvedAccountId) } : undefined,
    );
  }

  buildCreateCampaignPayload(input: CreateSearchCampaignInput) {
    enforceDailyBudgetCap(input.dailyBudget, input.maxBudgetCap ?? 50, input.allowCapOverride);
    const resolvedAccountId = Number(input.accountId || this.config.accountId || 0);
    const biddingScheme = input.maxCpc
      ? {
          Type: 'MaxClicks',
          MaxCpc: { Amount: Number(input.maxCpc.toFixed(2)) },
        }
      : { Type: 'MaxClicks' };

    return {
      AccountId: resolvedAccountId,
      Campaigns: [
        {
          Name: input.name,
          CampaignType: 'Search',
          Status: 'Paused',
          BudgetType: 'DailyBudgetStandard',
          DailyBudget: Number(input.dailyBudget.toFixed(2)),
          TimeZone: input.timeZone || 'PacificTimeUSCanadaTijuana',
          Languages: input.languages?.length ? input.languages : ['English'],
          BiddingScheme: biddingScheme,
        },
      ],
    };
  }

  async createSearchCampaign(input: CreateSearchCampaignInput, options?: { dryRun?: boolean }) {
    const payload = this.buildCreateCampaignPayload(input);
    if (options?.dryRun !== false) {
      return { dryRun: true, endpoint: '/Campaigns', payload };
    }
    if (!payload.AccountId) {
      throw new Error('MICROSOFT_ADS_ACCOUNT_ID is required for write operations.');
    }
    return this.request<{ CampaignIds?: number[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/Campaigns',
      'POST',
      payload,
      { accountId: String(payload.AccountId) },
    );
  }

  async updateCampaignStatus(
    campaignId: number,
    status: 'Paused' | 'Active',
    confirmActivate = false,
    accountId?: string,
  ) {
    if (status === 'Active' && confirmActivate !== true) {
      throw new Error(
        'Safety guardrail: activating a campaign (Status: Active) requires confirmActivate = true.',
      );
    }
    const resolvedAccountId = Number(accountId || this.config.accountId);
    if (!resolvedAccountId) throw new Error('AccountId is required.');

    return this.request<{ PartialErrors?: unknown[] }>(
      'campaign',
      '/Campaigns',
      'PUT',
      {
        AccountId: resolvedAccountId,
        Campaigns: [{ Id: campaignId, Status: status }],
      },
      { accountId: String(resolvedAccountId) },
    );
  }

  async createAdGroup(campaignId: number, adGroup: CreateAdGroupInput, accountId?: string) {
    return this.request<{ AdGroupIds?: number[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/AdGroups',
      'POST',
      {
        CampaignId: campaignId,
        AdGroups: [
          {
            Name: adGroup.name,
            Status: 'Active',
            Language: adGroup.language || 'English',
            ...(adGroup.cpcBid ? { CpcBid: { Amount: Number(adGroup.cpcBid.toFixed(2)) } } : {}),
          },
        ],
      },
      accountId ? { accountId } : undefined,
    );
  }

  buildResponsiveSearchAdPayload(adGroupId: number, ad: ResponsiveSearchAdInput) {
    const validation = validateRsa(ad);
    if (!validation.ok) {
      throw new Error(`Invalid RSA: ${validation.errors.join(' | ')}`);
    }

    return {
      AdGroupId: adGroupId,
      Ads: [
        {
          Type: 'ResponsiveSearchAd',
          Status: 'Active',
          FinalUrls: [ad.finalUrl],
          ...(ad.path1 ? { Path1: ad.path1 } : {}),
          ...(ad.path2 ? { Path2: ad.path2 } : {}),
          Headlines: ad.headlines.map((text) => ({
            Asset: { Type: 'TextAsset', Text: text.trim() },
          })),
          Descriptions: ad.descriptions.map((text) => ({
            Asset: { Type: 'TextAsset', Text: text.trim() },
          })),
        },
      ],
    };
  }

  async createResponsiveSearchAd(adGroupId: number, ad: ResponsiveSearchAdInput, accountId?: string) {
    const payload = this.buildResponsiveSearchAdPayload(adGroupId, ad);
    return this.request<{ AdIds?: number[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/Ads',
      'POST',
      payload,
      accountId ? { accountId } : undefined,
    );
  }

  async addKeywords(adGroupId: number, keywords: KeywordInput[], accountId?: string) {
    return this.request<{ KeywordIds?: number[]; PartialErrors?: unknown[] }>(
      'campaign',
      '/Keywords',
      'POST',
      {
        AdGroupId: adGroupId,
        Keywords: keywords.map((kw) => ({
          Text: kw.text.trim(),
          MatchType: kw.matchType,
          Status: 'Active',
          ...(kw.bid ? { Bid: { Amount: Number(kw.bid.toFixed(2)) } } : {}),
        })),
      },
      accountId ? { accountId } : undefined,
    );
  }

  async addNegativeKeywords(
    entityId: number,
    entityType: 'Campaign' | 'AdGroup',
    negatives: string[],
    accountId?: string,
  ) {
    const validation = validateNegativeKeywords(negatives);
    if (!validation.ok) {
      throw new Error(`Negative keyword blocked: ${validation.errors.join(' | ')}`);
    }

    return this.request<{ NestedPartialErrors?: unknown[] }>(
      'campaign',
      '/NegativeKeywords',
      'POST',
      {
        EntityNegativeKeywords: [
          {
            EntityId: entityId,
            EntityType: entityType,
            NegativeKeywords: negatives.map((text) => ({
              Text: text.trim(),
              MatchType: 'Phrase',
            })),
          },
        ],
      },
      accountId ? { accountId } : undefined,
    );
  }

  buildLocationTargetingPayload(campaignId: number, locationIds: number[], peopleInOnly = true) {
    const criterions: Array<Record<string, unknown>> = locationIds.map((locationId) => ({
      Type: 'BiddableCampaignCriterion',
      CampaignId: campaignId,
      Criterion: {
        Type: 'LocationCriterion',
        LocationId: locationId,
      },
    }));
    criterions.push({
      Type: 'BiddableCampaignCriterion',
      CampaignId: campaignId,
      Criterion: {
        Type: 'LocationIntentCriterion',
        IntentOption: peopleInOnly ? 'PeopleIn' : 'PeopleInOrSearchingForOrViewingPages',
      },
    });
    return {
      CampaignCriterions: criterions,
      CriterionType: 'Targets',
    };
  }

  async setLocationTargeting(
    campaignId: number,
    locationIds: number[],
    peopleInOnly = true,
    accountId?: string,
  ) {
    const payload = this.buildLocationTargetingPayload(campaignId, locationIds, peopleInOnly);
    return this.request<{ CampaignCriterionIds?: number[]; NestedPartialErrors?: unknown[] }>(
      'campaign',
      '/CampaignCriterions',
      'POST',
      payload,
      accountId ? { accountId } : undefined,
    );
  }

  async deployCampaignBundle(
    bundle: SearchCampaignBundleInput,
    options?: { dryRun?: boolean; accountId?: string },
  ) {
    const rsaCheck = validateRsa(bundle.ad);
    if (!rsaCheck.ok) {
      throw new Error(`Invalid RSA in "${bundle.campaignName}": ${rsaCheck.errors.join(' | ')}`);
    }
    const negCheck = validateNegativeKeywords(bundle.negativeKeywords);
    if (!negCheck.ok) {
      throw new Error(
        `Invalid negative keywords in "${bundle.campaignName}": ${negCheck.errors.join(' | ')}`,
      );
    }

    const campaignPayload = this.buildCreateCampaignPayload({
      name: bundle.campaignName,
      dailyBudget: bundle.dailyBudget,
      maxCpc: bundle.maxCpc,
      timeZone: bundle.timeZone,
      languages: bundle.language ? [bundle.language] : undefined,
      accountId: options?.accountId,
    });
    const locationPayload = this.buildLocationTargetingPayload(
      0,
      bundle.locationIds || [],
      bundle.peopleInOnly !== false,
    );
    const adPayload = this.buildResponsiveSearchAdPayload(0, bundle.ad);

    if (options?.dryRun !== false) {
      return {
        dryRun: true,
        campaignName: bundle.campaignName,
        enforcedStatus: 'Paused',
        enforcedType: 'Search',
        dailyBudget: bundle.dailyBudget,
        maxCpc: bundle.maxCpc,
        keywordsCount: bundle.keywords.length,
        negativeKeywordsCount: bundle.negativeKeywords.length,
        sitelinksCount: bundle.sitelinks?.length || 0,
        finalUrl: bundle.ad.finalUrl,
        payloads: {
          campaign: campaignPayload,
          locationTargeting: locationPayload,
          ad: adPayload,
        },
      };
    }

    const campRes = (await this.createSearchCampaign(
      {
        name: bundle.campaignName,
        dailyBudget: bundle.dailyBudget,
        maxCpc: bundle.maxCpc,
        timeZone: bundle.timeZone,
        languages: bundle.language ? [bundle.language] : undefined,
        accountId: options?.accountId,
      },
      { dryRun: false },
    )) as { CampaignIds?: number[]; PartialErrors?: unknown[] };

    const campaignId = campRes.CampaignIds?.[0];
    if (!campaignId) {
      throw new Error(`Failed to create campaign "${bundle.campaignName}": ${JSON.stringify(campRes)}`);
    }

    const locationRes = await this.setLocationTargeting(
      campaignId,
      bundle.locationIds || [],
      bundle.peopleInOnly !== false,
      options?.accountId,
    );

    const agRes = await this.createAdGroup(
      campaignId,
      {
        name: bundle.adGroupName,
        cpcBid: bundle.maxCpc,
        language: bundle.language || 'English',
      },
      options?.accountId,
    );
    const adGroupId = agRes.AdGroupIds?.[0];
    if (!adGroupId) {
      throw new Error(`Failed to create AdGroup "${bundle.adGroupName}": ${JSON.stringify(agRes)}`);
    }

    const kwRes = await this.addKeywords(adGroupId, bundle.keywords, options?.accountId);
    const negRes = await this.addNegativeKeywords(
      campaignId,
      'Campaign',
      bundle.negativeKeywords,
      options?.accountId,
    );
    const adRes = await this.createResponsiveSearchAd(adGroupId, bundle.ad, options?.accountId);

    return {
      dryRun: false,
      campaignId,
      adGroupId,
      status: 'Paused',
      results: {
        campaign: campRes,
        location: locationRes,
        adGroup: agRes,
        keywords: kwRes,
        negatives: negRes,
        ad: adRes,
      },
    };
  }
}
