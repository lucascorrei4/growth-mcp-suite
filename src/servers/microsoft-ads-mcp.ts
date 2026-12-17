#!/usr/bin/env node
import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { MicrosoftAdsClient } from '../lib/microsoft-ads-client';
import { buildMicrosoftAdsEditorCsv, type SearchCampaignBundleInput } from '../lib/microsoft-ads-schema';

const TOOLS: Tool[] = [
  {
    name: 'msads_status',
    description:
      'Check which Microsoft Advertising API v13 credentials are configured (without exposing secrets) and whether the account is ready for writes.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'msads_auth_url',
    description:
      'Generate a Microsoft Entra ID OAuth 2.0 authorization URL with msads.manage + offline_access scope.',
    inputSchema: {
      type: 'object',
      properties: {
        redirect_uri: {
          type: 'string',
          description: 'Registered Entra ID redirect URI (default: http://localhost:8085/callback).',
        },
      },
    },
  },
  {
    name: 'msads_list_accounts',
    description: 'List ad accounts linked to the configured Microsoft Advertising Customer ID.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'msads_list_campaigns',
    description: 'List Search campaigns in a Microsoft Advertising account.',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: {
          type: 'string',
          description: 'Account ID (defaults to MICROSOFT_ADS_ACCOUNT_ID env var).',
        },
      },
    },
  },
  {
    name: 'msads_list_uet_tags',
    description: 'List Microsoft Advertising UET tags for conversion tracking.',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: { type: 'string', description: 'Optional account ID.' },
      },
    },
  },
  {
    name: 'msads_create_uet_tag',
    description: 'Create a new UET tag in Microsoft Advertising.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'UET tag name.' },
        description: { type: 'string', description: 'Optional description.' },
        account_id: { type: 'string', description: 'Optional account ID.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'msads_create_search_campaign',
    description:
      'Create a Microsoft Ads Search campaign always in Status: Paused, capped at daily budget limit. Uses dry_run=true by default.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Campaign name.' },
        daily_budget: { type: 'number', description: 'Daily budget (safety cap 50/day without override).' },
        max_cpc: { type: 'number', description: 'Optional max CPC.' },
        time_zone: { type: 'string', description: 'Optional Microsoft Ads timezone string.' },
        languages: { type: 'array', items: { type: 'string' }, description: 'Target languages.' },
        account_id: { type: 'string', description: 'Optional account ID.' },
        dry_run: { type: 'boolean', description: 'When true (default), returns validated payload without API write.' },
      },
      required: ['name', 'daily_budget'],
    },
  },
  {
    name: 'msads_update_campaign_status',
    description:
      'Update campaign status to Paused or Active (requires confirm_activate=true to activate).',
    inputSchema: {
      type: 'object',
      properties: {
        campaign_id: { type: 'number', description: 'Numeric campaign ID.' },
        status: { type: 'string', enum: ['Paused', 'Active'], description: 'Target status.' },
        confirm_activate: {
          type: 'boolean',
          description: 'Explicit confirmation required when status is Active.',
        },
        account_id: { type: 'string', description: 'Optional account ID.' },
      },
      required: ['campaign_id', 'status'],
    },
  },
  {
    name: 'msads_add_negative_keywords',
    description:
      'Add Phrase-match negative keywords to a campaign or ad group with commercial-intent blocklist protection.',
    inputSchema: {
      type: 'object',
      properties: {
        entity_id: { type: 'number', description: 'Campaign or AdGroup ID.' },
        entity_type: { type: 'string', enum: ['Campaign', 'AdGroup'], description: 'Entity type.' },
        negatives: { type: 'array', items: { type: 'string' }, description: 'Negative terms.' },
        account_id: { type: 'string', description: 'Optional account ID.' },
      },
      required: ['entity_id', 'entity_type', 'negatives'],
    },
  },
  {
    name: 'msads_deploy_campaign_bundle',
    description:
      'Validate and deploy a full Search campaign bundle (Paused campaign + Geo + AdGroup + Keywords + Negatives + RSA) or export Editor CSV. Defaults to dry_run=true.',
    inputSchema: {
      type: 'object',
      properties: {
        bundle: { type: 'object', description: 'SearchCampaignBundleInput JSON object.' },
        account_id: { type: 'string', description: 'Optional account ID.' },
        dry_run: { type: 'boolean', description: 'When true (default), validates and previews without writing.' },
        include_csv: { type: 'boolean', description: 'When true, also returns Microsoft Ads Editor CSV.' },
      },
      required: ['bundle'],
    },
  },
];

const server = new Server(
  { name: 'growth-mcp-msads', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  const client = new MicrosoftAdsClient();

  try {
    let result: unknown;

    switch (name) {
      case 'msads_status':
        result = client.getStatus();
        break;

      case 'msads_auth_url':
        result = {
          authorizeUrl: client.buildOAuthAuthorizeUrl(
            typeof args.redirect_uri === 'string' ? args.redirect_uri : undefined,
          ),
        };
        break;

      case 'msads_list_accounts':
        result = await client.listAccounts();
        break;

      case 'msads_list_campaigns':
        result = await client.listCampaigns(
          typeof args.account_id === 'string' ? args.account_id : undefined,
        );
        break;

      case 'msads_list_uet_tags':
        result = await client.listUetTags(
          typeof args.account_id === 'string' ? args.account_id : undefined,
        );
        break;

      case 'msads_create_uet_tag':
        result = await client.createUetTag(
          String(args.name),
          typeof args.description === 'string' ? args.description : undefined,
          typeof args.account_id === 'string' ? args.account_id : undefined,
        );
        break;

      case 'msads_create_search_campaign':
        result = await client.createSearchCampaign(
          {
            name: String(args.name),
            dailyBudget: Number(args.daily_budget),
            maxCpc: typeof args.max_cpc === 'number' ? args.max_cpc : undefined,
            timeZone: typeof args.time_zone === 'string' ? args.time_zone : undefined,
            languages: Array.isArray(args.languages) ? args.languages.map(String) : undefined,
            accountId: typeof args.account_id === 'string' ? args.account_id : undefined,
          },
          { dryRun: args.dry_run !== false },
        );
        break;

      case 'msads_update_campaign_status':
        result = await client.updateCampaignStatus(
          Number(args.campaign_id),
          args.status as 'Paused' | 'Active',
          args.confirm_activate === true,
          typeof args.account_id === 'string' ? args.account_id : undefined,
        );
        break;

      case 'msads_add_negative_keywords':
        result = await client.addNegativeKeywords(
          Number(args.entity_id),
          args.entity_type as 'Campaign' | 'AdGroup',
          Array.isArray(args.negatives) ? args.negatives.map(String) : [],
          typeof args.account_id === 'string' ? args.account_id : undefined,
        );
        break;

      case 'msads_deploy_campaign_bundle': {
        const bundle = args.bundle as SearchCampaignBundleInput | undefined;
        if (!bundle) {
          throw new Error('Provide a valid bundle object.');
        }
        const deployRes = await client.deployCampaignBundle(bundle, {
          dryRun: args.dry_run !== false,
          accountId: typeof args.account_id === 'string' ? args.account_id : undefined,
        });
        result = {
          ...deployRes,
          ...(args.include_csv === true ? { csv: buildMicrosoftAdsEditorCsv([bundle]) } : {}),
        };
        break;
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: 'text', text: `Error in ${name}: ${message}` }] };
  }
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[growth-mcp-msads] Running on stdio');
}

if (require.main === module) {
  run().catch((err) => {
    console.error('[growth-mcp-msads] Fatal error:', err);
    process.exit(1);
  });
}
