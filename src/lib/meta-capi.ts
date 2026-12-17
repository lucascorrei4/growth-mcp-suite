import crypto from 'node:crypto';

export interface MetaCapiUserDataInput {
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  fbp?: string;
  fbc?: string;
  ip?: string;
  userAgent?: string;
}

export interface MetaCapiEventInput {
  eventName: string;
  eventId?: string;
  eventSourceUrl: string;
  userData?: MetaCapiUserDataInput;
  customData?: Record<string, unknown>;
  testEventCode?: string;
  eventTime?: number;
}

export function hashSha256(val?: string): string | undefined {
  if (!val) return undefined;
  const clean = val.trim().toLowerCase();
  if (!clean) return undefined;
  return crypto.createHash('sha256').update(clean).digest('hex');
}

export function buildCapiPayload(input: MetaCapiEventInput, accessToken: string) {
  if (!input.eventName || !input.eventName.trim()) {
    throw new Error('event_name is required for Meta CAPI events.');
  }
  if (!input.eventSourceUrl || !input.eventSourceUrl.startsWith('http')) {
    throw new Error('A valid http(s) event_source_url is required.');
  }

  const rawUser = input.userData || {};
  const userData: Record<string, unknown> = {};
  if (rawUser.email) userData.em = [hashSha256(rawUser.email)];
  if (rawUser.phone) userData.ph = [hashSha256(rawUser.phone)];
  if (rawUser.firstName) userData.fn = [hashSha256(rawUser.firstName)];
  if (rawUser.lastName) userData.ln = [hashSha256(rawUser.lastName)];
  if (rawUser.ip) userData.client_ip_address = rawUser.ip;
  if (rawUser.userAgent) userData.client_user_agent = rawUser.userAgent;
  if (rawUser.fbp) userData.fbp = rawUser.fbp;
  if (rawUser.fbc) userData.fbc = rawUser.fbc;

  const eventId =
    input.eventId || `ev_mcp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const payload: Record<string, unknown> = {
    data: [
      {
        event_name: input.eventName.trim(),
        event_time: input.eventTime ?? Math.floor(Date.now() / 1000),
        action_source: 'website',
        event_id: eventId,
        event_source_url: input.eventSourceUrl,
        user_data: userData,
        ...(input.customData ? { custom_data: input.customData } : {}),
      },
    ],
    access_token: accessToken,
  };

  if (input.testEventCode) {
    payload.test_event_code = input.testEventCode;
  }

  return { eventId, payload };
}
