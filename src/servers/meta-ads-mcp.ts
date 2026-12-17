#!/usr/bin/env node
import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';
import { buildCapiPayload } from '../lib/meta-capi';

const GRAPH_URL = 'https://graph.facebook.com/v21.0';

function requireAccessToken(): string {
  const token = (process.env.META_ACCESS_TOKEN || process.env.META_CAPI_TOKEN || '').trim();
  if (!token) {
    throw new Error('Missing META_ACCESS_TOKEN environment variable.');
  }
  return token;
}

function resolveAdAccountId(argVal?: unknown): string {
  const id = (typeof argVal === 'string' ? argVal.trim() : '') || (process.env.META_AD_ACCOUNT_ID || '').trim();
  if (!id) {
    throw new Error('Missing ad_account_id. Pass it as an argument or set META_AD_ACCOUNT_ID.');
  }
  return id;
}

function resolvePixelId(argVal?: unknown): string {
  const id = (typeof argVal === 'string' ? argVal.trim() : '') || (process.env.META_PIXEL_ID || '').trim();
  if (!id) {
    throw new Error('Missing pixel_id. Pass it as an argument or set META_PIXEL_ID.');
  }
  return id;
}

const TOOLS: Tool[] = [
  {
    name: 'meta_get_account_insights',
    description: 'Fetch aggregated Meta Ads account insights (spend, impressions, reach, clicks, CPC, CPM, CTR, actions).',
    inputSchema: {
      type: 'object',
      properties: {
        ad_account_id: { type: 'string', description: 'Meta Ad Account ID prefixed with act_ (or META_AD_ACCOUNT_ID env).' },
        date_preset: { type: 'string', description: 'Date preset: today, yesterday, last_7d, last_14d, last_30d, maximum.' },
        time_range: {
          type: 'object',
          properties: { since: { type: 'string' }, until: { type: 'string' } },
          description: 'Custom date range (YYYY-MM-DD).',
        },
        time_increment: { type: 'number', description: 'Set to 1 for daily breakdown.' },
      },
    },
  },
  {
    name: 'meta_list_campaigns',
    description: 'List Meta Ads campaigns with status, objective, and daily/lifetime budgets.',
    inputSchema: {
      type: 'object',
      properties: {
        ad_account_id: { type: 'string', description: 'Ad account ID (or META_AD_ACCOUNT_ID env).' },
        status_filter: { type: 'array', items: { type: 'string' }, description: 'Optional filter (e.g. ["ACTIVE", "PAUSED"]).' },
      },
    },
  },
  {
    name: 'meta_get_campaign_insights',
    description: 'Fetch detailed performance insights for a specific Meta campaign.',
    inputSchema: {
      type: 'object',
      properties: {
        campaign_id: { type: 'string', description: 'Campaign ID.' },
        date_preset: { type: 'string', description: 'Date preset (default: maximum).' },
        time_increment: { type: 'number', description: 'Set to 1 for daily breakdown.' },
      },
      required: ['campaign_id'],
    },
  },
  {
    name: 'meta_list_adsets',
    description: 'List ad sets for a campaign or ad account.',
    inputSchema: {
      type: 'object',
      properties: {
        campaign_id: { type: 'string', description: 'Campaign ID (optional).' },
        ad_account_id: { type: 'string', description: 'Ad account ID (or META_AD_ACCOUNT_ID env).' },
      },
    },
  },
  {
    name: 'meta_list_ads',
    description: 'List ads with creative details (title, body, link, image/thumbnail URL).',
    inputSchema: {
      type: 'object',
      properties: {
        adset_id: { type: 'string', description: 'Ad set ID (optional).' },
        campaign_id: { type: 'string', description: 'Campaign ID (optional).' },
        ad_account_id: { type: 'string', description: 'Ad account ID (or META_AD_ACCOUNT_ID env).' },
      },
    },
  },
  {
    name: 'meta_update_status',
    description: 'Update status of a campaign, ad set, or ad to ACTIVE or PAUSED. Requires confirm_status_change=true.',
    inputSchema: {
      type: 'object',
      properties: {
        object_id: { type: 'string', description: 'Campaign, ad set, or ad ID.' },
        status: { type: 'string', enum: ['ACTIVE', 'PAUSED'], description: 'Target status.' },
        confirm_status_change: { type: 'boolean', description: 'Explicit safety confirmation flag.' },
      },
      required: ['object_id', 'status', 'confirm_status_change'],
    },
  },
  {
    name: 'meta_send_capi_event',
    description: 'Send a server-side conversion event via Meta Conversions API (CAPI) with SHA-256 PII hashing and event_id deduplication.',
    inputSchema: {
      type: 'object',
      properties: {
        pixel_id: { type: 'string', description: 'Dataset/Pixel ID (or META_PIXEL_ID env).' },
        event_name: { type: 'string', description: 'Event name (PageView, ViewContent, Lead, Purchase, etc.).' },
        event_id: { type: 'string', description: 'Unique deduplication event_id (auto-generated if omitted).' },
        event_source_url: { type: 'string', description: 'Canonical http(s) URL where the conversion occurred.' },
        user_data: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            phone: { type: 'string' },
            firstName: { type: 'string' },
            lastName: { type: 'string' },
            fbp: { type: 'string' },
            fbc: { type: 'string' },
            ip: { type: 'string' },
            userAgent: { type: 'string' },
          },
        },
        custom_data: { type: 'object' },
        test_event_code: { type: 'string', description: 'Optional Events Manager test_event_code.' },
      },
      required: ['event_name'],
    },
  },
  {
    name: 'meta_get_dataset_info',
    description: 'Inspect status and metadata of a Meta Pixel / Dataset.',
    inputSchema: {
      type: 'object',
      properties: {
        pixel_id: { type: 'string', description: 'Dataset/Pixel ID (or META_PIXEL_ID env).' },
      },
    },
  },
];

async function handleToolCall(name: string, args: Record<string, any>) {
  const token = requireAccessToken();

  switch (name) {
    case 'meta_get_account_insights': {
      const adAcc = resolveAdAccountId(args.ad_account_id);
      const params: Record<string, unknown> = {
        access_token: token,
        fields: 'spend,impressions,reach,clicks,inline_link_clicks,cpc,cpm,ctr,actions,cost_per_action_type',
      };
      if (args.time_range) {
        params.time_range = JSON.stringify(args.time_range);
      } else {
        params.date_preset = args.date_preset || 'last_30d';
      }
      if (args.time_increment) params.time_increment = args.time_increment;
      const res = await axios.get(`${GRAPH_URL}/${adAcc}/insights`, { params, timeout: 12000 });
      return res.data;
    }

    case 'meta_list_campaigns': {
      const adAcc = resolveAdAccountId(args.ad_account_id);
      const res = await axios.get(`${GRAPH_URL}/${adAcc}/campaigns`, {
        params: {
          access_token: token,
          fields: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time,updated_time',
          limit: 50,
        },
        timeout: 12000,
      });
      let items = res.data.data || [];
      if (Array.isArray(args.status_filter)) {
        items = items.filter(
          (c: { effective_status?: string; status?: string }) =>
            args.status_filter.includes(c.effective_status) || args.status_filter.includes(c.status),
        );
      }
      return { campaigns: items, count: items.length };
    }

    case 'meta_get_campaign_insights': {
      const params: Record<string, unknown> = {
        access_token: token,
        date_preset: args.date_preset || 'maximum',
        fields: 'spend,impressions,reach,clicks,inline_link_clicks,cpc,cpm,ctr,actions,cost_per_action_type,date_start,date_stop',
      };
      if (args.time_increment) params.time_increment = args.time_increment;
      const res = await axios.get(`${GRAPH_URL}/${args.campaign_id}/insights`, { params, timeout: 12000 });
      return res.data;
    }

    case 'meta_list_adsets': {
      const endpoint = args.campaign_id
        ? `${GRAPH_URL}/${args.campaign_id}/adsets`
        : `${GRAPH_URL}/${resolveAdAccountId(args.ad_account_id)}/adsets`;
      const res = await axios.get(endpoint, {
        params: {
          access_token: token,
          fields: 'id,name,status,effective_status,daily_budget,optimization_goal,targeting,promoted_object,created_time',
          limit: 50,
        },
        timeout: 12000,
      });
      return { adsets: res.data.data, count: res.data.data.length };
    }

    case 'meta_list_ads': {
      let endpoint = '';
      if (args.adset_id) endpoint = `${GRAPH_URL}/${args.adset_id}/ads`;
      else if (args.campaign_id) endpoint = `${GRAPH_URL}/${args.campaign_id}/ads`;
      else endpoint = `${GRAPH_URL}/${resolveAdAccountId(args.ad_account_id)}/ads`;

      const res = await axios.get(endpoint, {
        params: {
          access_token: token,
          fields: 'id,name,status,effective_status,creative{id,name,title,body,image_url,thumbnail_url},created_time',
          limit: 50,
        },
        timeout: 12000,
      });
      return { ads: res.data.data, count: res.data.data.length };
    }

    case 'meta_update_status': {
      if (args.confirm_status_change !== true) {
        throw new Error('Safety guardrail: confirm_status_change=true is required to mutate status.');
      }
      const res = await axios.post(`${GRAPH_URL}/${args.object_id}`, null, {
        params: { access_token: token, status: args.status },
        timeout: 10000,
      });
      return { success: res.data.success || true, updatedId: args.object_id, newStatus: args.status };
    }

    case 'meta_send_capi_event': {
      const pixelId = resolvePixelId(args.pixel_id);
      const sourceUrl = String(
        args.event_source_url || process.env.META_DEFAULT_SOURCE_URL || '',
      ).trim();
      if (!sourceUrl) {
        throw new Error('Missing event_source_url. Pass it or set META_DEFAULT_SOURCE_URL.');
      }
      const { eventId, payload } = buildCapiPayload(
        {
          eventName: String(args.event_name),
          eventId: typeof args.event_id === 'string' ? args.event_id : undefined,
          eventSourceUrl: sourceUrl,
          userData: args.user_data,
          customData: args.custom_data,
          testEventCode: typeof args.test_event_code === 'string' ? args.test_event_code : undefined,
        },
        token,
      );
      const res = await axios.post(`${GRAPH_URL}/${pixelId}/events`, payload, { timeout: 10000 });
      return { success: true, eventId, response: res.data };
    }

    case 'meta_get_dataset_info': {
      const pixelId = resolvePixelId(args.pixel_id);
      const res = await axios.get(`${GRAPH_URL}/${pixelId}`, {
        params: { access_token: token, fields: 'id,name,is_unavailable,creation_time' },
        timeout: 10000,
      });
      return res.data;
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function main() {
  const server = new Server(
    { name: 'growth-mcp-meta', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    try {
      const result = await handleToolCall(name, args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (err: any) {
      const errMsg = err?.response?.data?.error?.message || err?.message || String(err);
      return { isError: true, content: [{ type: 'text', text: `Error in ${name}: ${errMsg}` }] };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[growth-mcp-meta] Running on stdio');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[growth-mcp-meta] Fatal error:', err);
    process.exit(1);
  });
}
