/* ============================================================================
 * Helpers OAuth 2.0 PKCE & ArcGIS REST (navigateur — aucun secret codé en dur)
 * ========================================================================== */

function toBase64Url(bytes: Uint8Array): string {
  const bin = String.fromCharCode(...bytes);
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function generatePkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const rand = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = toBase64Url(rand);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

export function buildArcGisAuthorizeUrl(params: {
  portalUrl: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}): string {
  const base = params.portalUrl.replace(/\/+$/, '');
  const qs = new URLSearchParams({
    client_id: params.clientId,
    response_type: 'code',
    redirect_uri: params.redirectUri,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    state: params.state || 'rgcs-oauth',
  });
  return `${base}/sharing/rest/oauth2/authorize?${qs.toString()}`;
}

export interface ArcGisServiceSummary {
  currentVersion?: number;
  serviceDescription?: string;
  hasVersionedData?: boolean;
  capabilities?: string;
  syncEnabled?: boolean;
  maxRecordCount?: number;
  layers?: { id: number; name: string; geometryType: string }[];
}
