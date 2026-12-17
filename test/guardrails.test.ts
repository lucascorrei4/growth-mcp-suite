import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCapiPayload,
  buildMicrosoftAdsEditorCsv,
  containsEditorialDash,
  enforceDailyBudgetCap,
  hashSha256,
  MicrosoftAdsClient,
  resolveGoogleServiceAccountFromEnv,
  validateNegativeKeywords,
  validateRsa,
} from '../src/index';

test('hashSha256 normalizes email casing and whitespace before hashing', () => {
  assert.equal(hashSha256('  Alice@Example.COM '), hashSha256('alice@example.com'));
  assert.equal(hashSha256('   '), undefined);
});

test('buildCapiPayload hashes PII and enforces valid event_source_url', () => {
  const { eventId, payload } = buildCapiPayload(
    {
      eventName: 'Lead',
      eventSourceUrl: 'https://example.com/pricing',
      userData: {
        email: 'Buyer@Example.com',
        phone: '+14155550100',
        fbp: 'fb.1.1700000000.123456',
      },
      customData: { currency: 'USD', value: 99 },
    },
    'test-token',
  );

  assert.ok(eventId.startsWith('ev_mcp_'));
  const data = (payload.data as Array<Record<string, any>>)[0];
  assert.equal(data.event_name, 'Lead');
  assert.equal(data.user_data.em[0], hashSha256('buyer@example.com'));
  assert.equal(data.user_data.ph[0], hashSha256('+14155550100'));

  assert.throws(
    () => buildCapiPayload({ eventName: 'Lead', eventSourceUrl: 'not-a-url' }, 'test-token'),
    /valid http\(s\) event_source_url/i,
  );
});

test('enforceDailyBudgetCap rejects zero, negative, and over-cap budgets unless overridden', () => {
  assert.doesNotThrow(() => enforceDailyBudgetCap(25, 50, false));
  assert.throws(() => enforceDailyBudgetCap(0, 50, false), /Invalid daily budget/);
  assert.throws(() => enforceDailyBudgetCap(80, 50, false), /exceeds safety cap/);
  assert.doesNotThrow(() => enforceDailyBudgetCap(80, 50, true));
});

test('validateNegativeKeywords blocks high-intent commercial keywords', () => {
  const ok = validateNegativeKeywords(['free template', 'reddit', 'open source alternative']);
  assert.equal(ok.ok, true);

  const blocked = validateNegativeKeywords(['free trial', 'pricing comparison', 'how much cost']);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.errors.some((e) => e.includes('pricing')));
  assert.ok(blocked.errors.some((e) => e.includes('cost')));
});

test('validateRsa checks HTTPS, character limits, and editorial dashes', () => {
  const valid = validateRsa({
    headlines: ['Zero-Downtime Postgres', 'Managed Database Clusters', 'Deploy in 60 Seconds'],
    descriptions: [
      'Automated logical replication and 30-day point-in-time recovery for SaaS teams.',
      'Start with a dedicated cluster and scale read replicas without maintenance windows.',
    ],
    finalUrl: 'https://example.com/postgres',
    path1: 'postgres',
    path2: 'cloud',
  });
  assert.equal(valid.ok, true);

  const invalid = validateRsa({
    headlines: [
      'Too Short',
      'This Headline Is Clearly Over Thirty Characters Long',
      `No Em Dash \u2014 Allowed`,
    ],
    descriptions: ['Only one description'],
    finalUrl: 'http://example.com',
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.length >= 4);
  assert.equal(containsEditorialDash('Hello \u2014 World'), true);
  assert.equal(containsEditorialDash('Hello - World'), false);
});

test('MicrosoftAdsClient enforces dryRun by default and requires confirmActivate for Active status', async () => {
  const client = new MicrosoftAdsClient({ environment: 'sandbox', accountId: '12345' });
  const dry = await client.createSearchCampaign({ name: 'Test Search', dailyBudget: 20 });
  assert.equal((dry as any).dryRun, true);
  assert.equal((dry as any).payload.Campaigns[0].Status, 'Paused');

  await assert.rejects(
    () => client.updateCampaignStatus(999, 'Active', false),
    /requires confirmActivate = true/,
  );

  const csv = buildMicrosoftAdsEditorCsv([
    {
      campaignName: 'Acme Search',
      adGroupName: 'Core',
      dailyBudget: 25,
      maxCpc: 1.5,
      keywords: [{ text: 'managed postgres', matchType: 'Exact' }],
      negativeKeywords: ['free', 'torrent'],
      ad: {
        headlines: ['Managed Postgres', 'Zero Downtime Cutover', '30-Day PITR Backups'],
        descriptions: [
          'Run production Postgres with automated failover and instant read replicas.',
          'Migrate multi-terabyte workloads with sub-second cutover windows.',
        ],
        finalUrl: 'https://example.com/postgres',
      },
    },
  ]);
  assert.ok(csv.includes('Campaign,Paused,Acme Search,Search,25.00'));
});

test('resolveGoogleServiceAccountFromEnv parses inline JSON credentials safely', () => {
  const creds = resolveGoogleServiceAccountFromEnv({
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: 'bot@example.iam.gserviceaccount.com',
      private_key: 'LINE1\\nLINE2',
    }),
  });
  assert.equal(creds?.clientEmail, 'bot@example.iam.gserviceaccount.com');
  assert.equal(creds?.privateKey, 'LINE1\nLINE2');
});
