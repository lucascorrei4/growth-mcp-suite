# growth-mcp-suite

![CI](https://img.shields.io/github/actions/workflow/status/lucascorrei4/growth-mcp-suite/ci.yml?branch=main&label=CI)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)
![MCP](https://img.shields.io/badge/MCP-1.24-6E56CF.svg)

A production-ready suite of **4 Model Context Protocol (MCP) servers** for **Growth Engineers, Technical SEO leads, and AI agent workflows**, covering analytics, indexing, and paid acquisition with built-in financial and compliance guardrails.

## Included MCP Servers

| Binary / Server | Domain | Capabilities |
| --- | --- | --- |
| `growth-mcp-ga4` | **GA4 & GTM** | Run GA4 Data API reports, inspect real-time traffic, detect daily conversion anomalies, list conversion events, and audit GTM tags/triggers/variables. |
| `growth-mcp-gsc` | **Google Search Console & IndexNow** | Query Search Analytics (`final` or `all` state), list/submit sitemaps, run URL Inspection API diagnostics, spot-check sitemap coverage, and submit batches to IndexNow. |
| `growth-mcp-meta` | **Meta Ads & Conversions API (CAPI)** | Read account/campaign/adset/ad insights, update statuses (with confirmation gate), inspect pixels, and fire SHA-256 hashed server-side CAPI events with deduplication. |
| `growth-mcp-msads` | **Microsoft Advertising v13** | OAuth flow, UET tags, campaign listing, and safe campaign bundle deployment (`Paused` by default, `dry_run=true` by default, budget cap, RSA limits, negative keyword guard, Editor CSV export). |

## Safety Guardrails by Design

Giving LLM agents direct write access to ad accounts and indexing APIs requires deterministic safety layers:

- **Default `dry_run=true`**: Paid campaign creation and bundle deployment return validated API payloads without mutating live spend unless `dry_run: false` is explicitly passed.
- **Forced `Status: Paused`**: New Microsoft Ads campaigns are always created paused; activating requires `confirm_activate: true`. Meta status mutations require `confirm_status_change: true`.
- **Daily Budget Cap**: Rejects budgets above `50/day` unless explicitly overridden.
- **Commercial-Intent Negative Blocker**: Prevents agents from accidentally negating buying-intent terms (`price`, `pricing`, `cost`, `quote`, `buy`, `hire`).
- **RSA & Editorial Linter**: Enforces 30/90-character limits, `https://` final URLs, and zero em/en-dashes before hitting the API.
- **Zero Hardcoded Credentials**: All tokens and IDs are resolved exclusively from environment variables or explicit per-call arguments.

## Quickstart

```bash
npm install
npm run build
cp .env.example .env
```

## Claude Desktop / Cursor / Claude Code Configuration

Add any subset of servers to your `mcp_config.json` (or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "growth-ga4": {
      "command": "node",
      "args": ["/ABS/PATH/TO/growth-mcp-suite/dist/servers/ga4-gtm-mcp.js"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/to/service-account.json",
        "GA4_PROPERTY_ID": "123456789"
      }
    },
    "growth-gsc": {
      "command": "node",
      "args": ["/ABS/PATH/TO/growth-mcp-suite/dist/servers/gsc-indexnow-mcp.js"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/to/service-account.json",
        "GSC_SITE_URL": "https://example.com/",
        "INDEXNOW_KEY": "your-indexnow-key"
      }
    },
    "growth-meta": {
      "command": "node",
      "args": ["/ABS/PATH/TO/growth-mcp-suite/dist/servers/meta-ads-mcp.js"],
      "env": {
        "META_ACCESS_TOKEN": "your-meta-token",
        "META_AD_ACCOUNT_ID": "act_1234567890",
        "META_PIXEL_ID": "123456789012345",
        "META_DEFAULT_SOURCE_URL": "https://example.com"
      }
    },
    "growth-msads": {
      "command": "node",
      "args": ["/ABS/PATH/TO/growth-mcp-suite/dist/servers/microsoft-ads-mcp.js"],
      "env": {
        "MICROSOFT_ADS_ENV": "sandbox",
        "MICROSOFT_ADS_CLIENT_ID": "your-client-id",
        "MICROSOFT_ADS_DEVELOPER_TOKEN": "your-dev-token",
        "MICROSOFT_ADS_REFRESH_TOKEN": "your-refresh-token",
        "MICROSOFT_ADS_CUSTOMER_ID": "123456789",
        "MICROSOFT_ADS_ACCOUNT_ID": "987654321"
      }
    }
  }
}
```

## Development

```bash
npm run typecheck
npm test
npm run build
```

## License

MIT License. Copyright (c) 2026 Lucas Correia.
