#!/usr/bin/env node
import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { google } from 'googleapis';
import { getGoogleAuthClient } from '../lib/google-auth';

const GA4_SCOPES = [
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/tagmanager.readonly',
];

function requireEnvOrArg(argVal: unknown, envKey: string, label: string): string {
  const val = typeof argVal === 'string' ? argVal.trim() : '';
  const fromEnv = (process.env[envKey] || '').trim();
  const resolved = val || fromEnv;
  if (!resolved) {
    throw new Error(`Missing ${label}. Pass it as a tool argument or set ${envKey}.`);
  }
  return resolved;
}

const server = new Server(
  { name: 'growth-mcp-ga4', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'ga4_run_report',
      description:
        'Run a Google Analytics 4 (GA4) Data API report with custom metrics, dimensions, and date range.',
      inputSchema: {
        type: 'object',
        properties: {
          propertyId: {
            type: 'string',
            description: 'GA4 property ID (defaults to GA4_PROPERTY_ID env var).',
          },
          startDate: {
            type: 'string',
            description: 'Start date (e.g. "7daysAgo", "30daysAgo", "2026-08-01"). Default: "7daysAgo".',
          },
          endDate: {
            type: 'string',
            description: 'End date (e.g. "today", "2026-08-04"). Default: "today".',
          },
          dimensions: {
            type: 'array',
            items: { type: 'string' },
            description: 'GA4 dimensions (e.g. ["pagePath", "sessionSourceMedium"]). Default: ["pagePath"].',
          },
          metrics: {
            type: 'array',
            items: { type: 'string' },
            description:
              'GA4 metrics (e.g. ["activeUsers", "screenPageViews", "conversions"]).',
          },
          limit: { type: 'number', description: 'Maximum rows to return. Default: 20.' },
        },
      },
    },
    {
      name: 'ga4_get_realtime',
      description:
        'Query real-time active users in GA4 broken down by page, country, and device category.',
      inputSchema: {
        type: 'object',
        properties: {
          propertyId: {
            type: 'string',
            description: 'GA4 property ID (defaults to GA4_PROPERTY_ID env var).',
          },
        },
      },
    },
    {
      name: 'ga4_detect_anomalies',
      description:
        'Return daily GA4 time-series metrics (views, users, conversions, events) to spot traffic or conversion anomalies.',
      inputSchema: {
        type: 'object',
        properties: {
          propertyId: {
            type: 'string',
            description: 'GA4 property ID (defaults to GA4_PROPERTY_ID env var).',
          },
          days: { type: 'number', description: 'Number of past days to inspect (default: 14).' },
        },
      },
    },
    {
      name: 'ga4_list_conversions',
      description: 'List event counts and conversion totals by eventName in GA4.',
      inputSchema: {
        type: 'object',
        properties: {
          propertyId: {
            type: 'string',
            description: 'GA4 property ID (defaults to GA4_PROPERTY_ID env var).',
          },
          startDate: { type: 'string', description: 'Start date (default: "30daysAgo").' },
          endDate: { type: 'string', description: 'End date (default: "today").' },
        },
      },
    },
    {
      name: 'gtm_list_tags',
      description: 'List all tags configured in a Google Tag Manager live workspace.',
      inputSchema: {
        type: 'object',
        properties: {
          accountId: { type: 'string', description: 'GTM Account ID (or GTM_ACCOUNT_ID env var).' },
          containerId: {
            type: 'string',
            description: 'GTM Container ID (or GTM_CONTAINER_ID env var).',
          },
        },
      },
    },
    {
      name: 'gtm_list_triggers',
      description: 'List all triggers configured in a Google Tag Manager live workspace.',
      inputSchema: {
        type: 'object',
        properties: {
          accountId: { type: 'string', description: 'GTM Account ID (or GTM_ACCOUNT_ID env var).' },
          containerId: {
            type: 'string',
            description: 'GTM Container ID (or GTM_CONTAINER_ID env var).',
          },
        },
      },
    },
    {
      name: 'gtm_list_variables',
      description: 'List all custom variables configured in a Google Tag Manager live workspace.',
      inputSchema: {
        type: 'object',
        properties: {
          accountId: { type: 'string', description: 'GTM Account ID (or GTM_ACCOUNT_ID env var).' },
          containerId: {
            type: 'string',
            description: 'GTM Container ID (or GTM_CONTAINER_ID env var).',
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    const auth = await getGoogleAuthClient(GA4_SCOPES);

    if (name.startsWith('ga4_')) {
      const propertyId = requireEnvOrArg(args.propertyId, 'GA4_PROPERTY_ID', 'GA4 propertyId');
      const normalizedProperty = `properties/${propertyId.replace(/^properties\//, '')}`;
      const analyticsdata = google.analyticsdata({ version: 'v1beta', auth: auth as any });

      if (name === 'ga4_run_report') {
        const startDate = (args.startDate as string) || '7daysAgo';
        const endDate = (args.endDate as string) || 'today';
        const dimensions = (args.dimensions as string[]) || ['pagePath'];
        const metrics = (args.metrics as string[]) || [
          'screenPageViews',
          'activeUsers',
          'conversions',
        ];
        const limit = typeof args.limit === 'number' ? String(args.limit) : '20';

        const res = await analyticsdata.properties.runReport({
          property: normalizedProperty,
          requestBody: {
            dateRanges: [{ startDate, endDate }],
            dimensions: dimensions.map((d) => ({ name: d })),
            metrics: metrics.map((m) => ({ name: m })),
            limit,
          },
        });

        const parsed = (res.data.rows || []).map((row) => {
          const item: Record<string, string> = {};
          (row.dimensionValues || []).forEach((d, i) => {
            item[dimensions[i]] = d.value || '';
          });
          (row.metricValues || []).forEach((m, i) => {
            item[metrics[i]] = m.value || '0';
          });
          return item;
        });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { propertyId, dateRange: { startDate, endDate }, rowCount: parsed.length, data: parsed },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (name === 'ga4_get_realtime') {
        const res = await analyticsdata.properties.runRealtimeReport({
          property: normalizedProperty,
          requestBody: {
            dimensions: [
              { name: 'unifiedScreenName' },
              { name: 'country' },
              { name: 'deviceCategory' },
            ],
            metrics: [{ name: 'activeUsers' }],
          },
        });

        const parsed = (res.data.rows || []).map((row) => ({
          page: row.dimensionValues?.[0]?.value,
          country: row.dimensionValues?.[1]?.value,
          device: row.dimensionValues?.[2]?.value,
          activeUsers: row.metricValues?.[0]?.value,
        }));

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { propertyId, totalActiveRows: parsed.length, realtimeData: parsed },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (name === 'ga4_detect_anomalies') {
        const days = typeof args.days === 'number' && args.days > 0 ? Math.floor(args.days) : 14;
        const res = await analyticsdata.properties.runReport({
          property: normalizedProperty,
          requestBody: {
            dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'today' }],
            dimensions: [{ name: 'date' }],
            metrics: [
              { name: 'screenPageViews' },
              { name: 'activeUsers' },
              { name: 'conversions' },
              { name: 'eventCount' },
            ],
          },
        });

        const dailyData = (res.data.rows || [])
          .map((r) => ({
            date: r.dimensionValues?.[0]?.value,
            views: parseInt(r.metricValues?.[0]?.value || '0', 10),
            users: parseInt(r.metricValues?.[1]?.value || '0', 10),
            conversions: parseInt(r.metricValues?.[2]?.value || '0', 10),
            events: parseInt(r.metricValues?.[3]?.value || '0', 10),
          }))
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ propertyId, days, trendAnalysis: dailyData }, null, 2),
            },
          ],
        };
      }

      if (name === 'ga4_list_conversions') {
        const startDate = (args.startDate as string) || '30daysAgo';
        const endDate = (args.endDate as string) || 'today';
        const res = await analyticsdata.properties.runReport({
          property: normalizedProperty,
          requestBody: {
            dateRanges: [{ startDate, endDate }],
            dimensions: [{ name: 'eventName' }],
            metrics: [{ name: 'conversions' }, { name: 'eventCount' }],
          },
        });

        const parsed = (res.data.rows || []).map((r) => ({
          eventName: r.dimensionValues?.[0]?.value,
          conversions: r.metricValues?.[0]?.value,
          totalEvents: r.metricValues?.[1]?.value,
        }));

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { propertyId, dateRange: { startDate, endDate }, events: parsed },
                null,
                2,
              ),
            },
          ],
        };
      }
    }

    if (name.startsWith('gtm_')) {
      const accountId = requireEnvOrArg(args.accountId, 'GTM_ACCOUNT_ID', 'GTM accountId');
      const containerId = requireEnvOrArg(args.containerId, 'GTM_CONTAINER_ID', 'GTM containerId');
      const tagmanager = google.tagmanager({ version: 'v2', auth: auth as any });
      const parentPath = `accounts/${accountId}/containers/${containerId}/workspaces/live`;

      if (name === 'gtm_list_tags') {
        const res = await tagmanager.accounts.containers.workspaces.tags.list({
          parent: parentPath,
        });
        return { content: [{ type: 'text', text: JSON.stringify(res.data.tag || [], null, 2) }] };
      }

      if (name === 'gtm_list_triggers') {
        const res = await tagmanager.accounts.containers.workspaces.triggers.list({
          parent: parentPath,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(res.data.trigger || [], null, 2) }],
        };
      }

      if (name === 'gtm_list_variables') {
        const res = await tagmanager.accounts.containers.workspaces.variables.list({
          parent: parentPath,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(res.data.variable || [], null, 2) }],
        };
      }
    }

    return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: `Error executing ${name}: ${message}` }],
    };
  }
});

async function runServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[growth-mcp-ga4] Running on stdio');
}

if (require.main === module) {
  runServer().catch((err) => {
    console.error('[growth-mcp-ga4] Fatal error:', err);
    process.exit(1);
  });
}
