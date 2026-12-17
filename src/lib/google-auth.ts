import fs from 'node:fs';
import { JWT } from 'google-auth-library';
import { google } from 'googleapis';

export interface GoogleServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
}

export function resolveGoogleServiceAccountFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): GoogleServiceAccountCreds | null {
  const rawJson = env.GOOGLE_SERVICE_ACCOUNT_JSON || env.GSC_CREDENTIALS;
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
    if (parsed.client_email && parsed.private_key) {
      return {
        clientEmail: parsed.client_email.trim(),
        privateKey: parsed.private_key.replace(/\\n/g, '\n'),
      };
    }
  }

  const clientEmail = (
    env.GA4_CLIENT_EMAIL ||
    env.GSC_CLIENT_EMAIL ||
    env.GOOGLE_CLIENT_EMAIL ||
    ''
  ).trim();
  const privateKey = (
    env.GA4_PRIVATE_KEY ||
    env.GSC_PRIVATE_KEY ||
    env.GOOGLE_PRIVATE_KEY ||
    ''
  ).replace(/\\n/g, '\n');

  if (clientEmail && privateKey) {
    return { clientEmail, privateKey };
  }

  return null;
}

export async function getGoogleAuthClient(scopes: string[]) {
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credsPath && fs.existsSync(credsPath)) {
    return new google.auth.GoogleAuth({ keyFile: credsPath, scopes });
  }

  const envCreds = resolveGoogleServiceAccountFromEnv(process.env);
  if (envCreds) {
    return new JWT({
      email: envCreds.clientEmail,
      key: envCreds.privateKey,
      scopes,
    });
  }

  // Fallback to Application Default Credentials (ADC)
  return new google.auth.GoogleAuth({ scopes });
}
