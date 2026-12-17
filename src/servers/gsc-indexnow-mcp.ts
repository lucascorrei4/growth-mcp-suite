#!/usr/bin/env node
import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { google } from 'googleapis';
import { getGoogleAuthClient } from '../lib/google-auth';

const GSC_SCOPES = ['https://www.googleapis.com/auth/webmasters'];

function resolveSiteUrl(argSite?: unknown): string {
  const raw = typeof argSite === 'string' ? argSite.trim() : '';
  const fromEnv = (process.env.GSC_SITE_URL || '').trim();
  const siteUrl = raw || fromEnv;
  if (!siteUrl) {
    throw new Error('Missing siteUrl. Pass siteUrl or set GSC_SITE_URL.');
  }
  return siteUrl;
}

async function fetchSitemapUrls(sitemapUrl: string): Promise<string[]> {
  const res = await fetch(sitemapUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch sitemap ${sitemapUrl}: ${res.status} ${res.statusText}`);
  }
  const xml = await res.text();
  return [...xml.matchAll(/<loc>(https?:\/\/[^<]+)<\/loc>/g)].map((m) => m[1].trim());
}

const server = new Server(
  { name: 'growth-mcp-gsc', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'gsc_search_analytics',
      description:
        'Query Google Search Console Search Analytics API (clicks, impressions, CTR, average position).',
      inputSchema: {
        type: 'object',
        properties: {
          siteUrl: {
            type: 'string',
            description: 'GSC property URL (e.g. "https://example.com/" or "sc-domain:example.com").',
          },
          startDate: { type: 'string', description: 'YYYY-MM-DD (default: 28 days ago).' },
          endDate: { type: 'string', description: 'YYYY-MM-DD (default: 3 days ago).' },
          dimensions: {
            type: 'array',
            items: { type: 'string' },
            description: 'Dimensions such as ["query", "page"], ["date"], or ["country"].',
          },
          rowLimit: { type: 'number', description: 'Max rows (1..25000, default: 100).' },
          dataState: {
            type: 'string',
            enum: ['final', 'all'],
            description: 'Whether to include fresh unfinalized data ("all") or finalized only ("final").',
          },
        },
      },
    },
    {
      name: 'gsc_list_sitemaps',
      description: 'List submitted sitemaps and indexed counts in Google Search Console.',
      inputSchema: {
        type: 'object',
        properties: {
          siteUrl: { type: 'string', description: 'GSC property URL.' },
        },
      },
    },
    {
      name: 'gsc_submit_sitemap',
      description: 'Submit or resubmit a sitemap URL to Google Search Console.',
      inputSchema: {
        type: 'object',
        properties: {
          siteUrl: { type: 'string', description: 'GSC property URL.' },
          sitemapUrl: { type: 'string', description: 'Full sitemap XML URL.' },
        },
        required: ['sitemapUrl'],
      },
    },
    {
      name: 'gsc_inspect_url',
      description:
        'Inspect indexing status, coverage state, canonical, and crawl date for a specific URL via GSC URL Inspection API.',
      inputSchema: {
        type: 'object',
        properties: {
          siteUrl: { type: 'string', description: 'GSC property URL.' },
          inspectionUrl: { type: 'string', description: 'Full URL to inspect.' },
        },
        required: ['inspectionUrl'],
      },
    },
    {
      name: 'gsc_coverage_spotcheck',
      description:
        'Sample up to 20 URLs from a sitemap and inspect their Google Search Console indexing status.',
      inputSchema: {
        type: 'object',
        properties: {
          siteUrl: { type: 'string', description: 'GSC property URL.' },
          sitemapUrl: { type: 'string', description: 'Sitemap XML URL.' },
          sampleSize: { type: 'number', description: 'URLs to inspect (1..20, default: 10).' },
        },
        required: ['sitemapUrl'],
      },
    },
    {
      name: 'indexnow_submit_urls',
      description:
        'Submit a batch of URLs to IndexNow (Bing, Yandex, Naver) for rapid crawl discovery.',
      inputSchema: {
        type: 'object',
        properties: {
          host: { type: 'string', description: 'Hostname (e.g. "example.com").' },
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of full https:// URLs belonging to host.',
          },
          key: { type: 'string', description: 'IndexNow verification key (or INDEXNOW_KEY env).' },
          keyLocation: { type: 'string', description: 'Optional custom URL for the key txt file.' },
        },
        required: ['host', 'urls'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    if (name === 'indexnow_submit_urls') {
      const host = String(args.host || '').trim();
      const urls = Array.isArray(args.urls) ? args.urls.map(String).filter(Boolean) : [];
      const key = String(args.key || process.env.INDEXNOW_KEY || '').trim();
      if (!host) throw new Error('host is required.');
      if (urls.length === 0) throw new Error('urls array must not be empty.');
      if (!key) throw new Error('Missing IndexNow key. Pass key argument or set INDEXNOW_KEY.');

      const body = {
        host,
        key,
        keyLocation:
          typeof args.keyLocation === 'string' && args.keyLocation.trim()
            ? args.keyLocation.trim()
            : `https://${host}/${key}.txt`,
        urlList: urls.slice(0, 10000),
      };

      const res = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { status: res.status, ok: res.ok, submittedCount: body.urlList.length, response: text },
              null,
              2,
            ),
          },
        ],
      };
    }

    const auth = await getGoogleAuthClient(GSC_SCOPES);
    const siteUrl = resolveSiteUrl(args.siteUrl);

    if (name === 'gsc_search_analytics') {
      const searchconsole = google.searchconsole({ version: 'v1', auth: auth as any });
      const endDefault = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
      const startDefault = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
      const startDate = typeof args.startDate === 'string' ? args.startDate : startDefault;
      const endDate = typeof args.endDate === 'string' ? args.endDate : endDefault;
      const dimensions = Array.isArray(args.dimensions) ? args.dimensions.map(String) : ['query'];
      const rowLimit = Math.min(25000, Math.max(1, Number(args.rowLimit || 100)));
      const dataState = args.dataState === 'all' ? 'all' : 'final';

      const res = await searchconsole.searchanalytics.query({
        siteUrl,
        requestBody: { startDate, endDate, dimensions, rowLimit, dataState },
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { siteUrl, startDate, endDate, rowCount: res.data.rows?.length || 0, rows: res.data.rows || [] },
              null,
              2,
            ),
          },
        ],
      };
    }

    if (name === 'gsc_list_sitemaps') {
      const searchconsole = google.searchconsole({ version: 'v1', auth: auth as any });
      const res = await searchconsole.sitemaps.list({ siteUrl });
      return {
        content: [
          { type: 'text', text: JSON.stringify(res.data.sitemap || [], null, 2) },
        ],
      };
    }

    if (name === 'gsc_submit_sitemap') {
      const sitemapUrl = String(args.sitemapUrl || '').trim();
      if (!sitemapUrl) throw new Error('sitemapUrl is required.');
      const searchconsole = google.searchconsole({ version: 'v1', auth: auth as any });
      await searchconsole.sitemaps.submit({ siteUrl, feedpath: sitemapUrl });
      return {
        content: [
          { type: 'text', text: JSON.stringify({ submitted: true, siteUrl, sitemapUrl }, null, 2) },
        ],
      };
    }

    if (name === 'gsc_inspect_url') {
      const inspectionUrl = String(args.inspectionUrl || '').trim();
      if (!inspectionUrl) throw new Error('inspectionUrl is required.');
      const searchconsole = google.searchconsole({ version: 'v1', auth: auth as any });
      const res = await searchconsole.urlInspection.index.inspect({
        requestBody: { inspectionUrl, siteUrl },
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(res.data.inspectionResult || {}, null, 2) }],
      };
    }

    if (name === 'gsc_coverage_spotcheck') {
      const sitemapUrl = String(args.sitemapUrl || '').trim();
      if (!sitemapUrl) throw new Error('sitemapUrl is required.');
      const sampleSize = Math.min(20, Math.max(1, Number(args.sampleSize || 10)));
      const urls = await fetchSitemapUrls(sitemapUrl);
      const sample = urls.slice(0, sampleSize);
      const searchconsole = google.searchconsole({ version: 'v1', auth: auth as any });

      const results = [];
      for (const url of sample) {
        const res = await searchconsole.urlInspection.index.inspect({
          requestBody: { inspectionUrl: url, siteUrl },
        });
        const idx = res.data.inspectionResult?.indexStatusResult;
        results.push({
          url,
          verdict: idx?.verdict || 'UNKNOWN',
          coverageState: idx?.coverageState || 'UNKNOWN',
          lastCrawlTime: idx?.lastCrawlTime || null,
        });
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { siteUrl, sitemapTotalUrls: urls.length, sampled: results.length, results },
              null,
              2,
            ),
          },
        ],
      };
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
  console.error('[growth-mcp-gsc] Running on stdio');
}

if (require.main === module) {
  runServer().catch((err) => {
    console.error('[growth-mcp-gsc] Fatal error:', err);
    process.exit(1);
  });
}
