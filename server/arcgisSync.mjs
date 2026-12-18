/* ============================================================================
 * Client ArcGIS REST Feature Service réel (côté serveur / proxy)
 * Supporte OAuth2 client_credentials / authorization_code, /FeatureServer?f=json,
 * /query paginé, /applyEdits, /addAttachment (multipart), createReplica & polling.
 * ========================================================================== */

function cleanBase(url) {
  return String(url || '').replace(/\/+$/, '');
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Réponse non JSON (${res.status}) depuis ${url}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} : ${data?.error?.message || text.slice(0, 200)}`);
  if (data?.error) throw new Error(`Erreur ArcGIS ${data.error.code}: ${data.error.message}`);
  return data;
}

export async function exchangeArcGisOAuthToken({ portalUrl, clientId, clientSecret, code, redirectUri, codeVerifier, refreshToken }) {
  const tokenUrl = `${cleanBase(portalUrl)}/sharing/rest/oauth2/token`;
  const form = new URLSearchParams();
  form.set('client_id', clientId);
  form.set('f', 'json');
  if (refreshToken) {
    form.set('grant_type', 'refresh_token');
    form.set('refresh_token', refreshToken);
  } else if (code) {
    form.set('grant_type', 'authorization_code');
    form.set('code', code);
    form.set('redirect_uri', redirectUri);
    if (codeVerifier) form.set('code_verifier', codeVerifier);
  } else {
    form.set('grant_type', 'client_credentials');
    if (clientSecret) form.set('client_secret', clientSecret);
  }
  return fetchJson(tokenUrl, { method: 'POST', body: form });
}

export async function fetchArcGisServiceInfo(featureServerUrl, token) {
  const qs = new URLSearchParams({ f: 'json' });
  if (token) qs.set('token', token);
  return fetchJson(`${cleanBase(featureServerUrl)}?${qs.toString()}`);
}

export async function fetchArcGisLayerSchema(featureServerUrl, layerId, token) {
  const qs = new URLSearchParams({ f: 'json' });
  if (token) qs.set('token', token);
  return fetchJson(`${cleanBase(featureServerUrl)}/${layerId}?${qs.toString()}`);
}

// Requête paginée automatique (gère exceededTransferLimit, plafond configurable pour millions d'objets)
export async function queryArcGisLayerAll({
  featureServerUrl,
  layerId = 0,
  where = '1=1',
  outFields = '*',
  outSR = '4326',
  pageSize = 1000,
  startOffset = 0,
  maxPages = 10000,
  token,
}) {
  const all = [];
  let offset = Math.max(0, Number(startOffset) || 0);
  let pages = 0;
  let hasMore = false;
  const rawCap = Number(maxPages);
  const cap = rawCap === 0 || !Number.isFinite(rawCap) ? Number.POSITIVE_INFINITY : Math.max(1, rawCap);
  while (pages < cap) {
    pages += 1;
    const qs = new URLSearchParams({
      where,
      outFields,
      outSR: String(outSR),
      returnGeometry: 'true',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
      f: 'geojson',
    });
    if (token) qs.set('token', token);
    const data = await fetchJson(`${cleanBase(featureServerUrl)}/${layerId}/query?${qs.toString()}`);
    const feats = Array.isArray(data.features) ? data.features : [];
    all.push(...feats);
    const exceeded = Boolean(data.exceededTransferLimit || data.properties?.exceededTransferLimit);
    offset += feats.length;
    if (!exceeded || feats.length < pageSize) {
      hasMore = false;
      break;
    }
    hasMore = true;
  }
  return { features: all, pages, nextOffset: offset, hasMore };
}

export async function applyArcGisEdits({
  featureServerUrl,
  layerId = 0,
  adds = [],
  updates = [],
  deletes = [],
  gdbVersion,
  rollbackOnFailure = true,
  batchSize = 500,
  token,
}) {
  const sendOne = async (a, u, d) => {
    const form = new URLSearchParams();
    form.set('f', 'json');
    form.set('rollbackOnFailure', String(rollbackOnFailure));
    if (a.length) form.set('adds', JSON.stringify(a));
    if (u.length) form.set('updates', JSON.stringify(u));
    if (d.length) form.set('deletes', d.join(','));
    if (gdbVersion) form.set('gdbVersion', gdbVersion);
    if (token) form.set('token', token);
    return fetchJson(`${cleanBase(featureServerUrl)}/${layerId}/applyEdits`, { method: 'POST', body: form });
  };
  const sz = Math.max(50, Math.min(2000, Number(batchSize) || 500));
  if (adds.length <= sz && updates.length <= sz && deletes.length <= sz) {
    return sendOne(adds, updates, deletes);
  }
  const addResults = [];
  const updateResults = [];
  const deleteResults = [];
  const maxLen = Math.max(adds.length, updates.length, deletes.length);
  let batches = 0;
  for (let i = 0; i < maxLen; i += sz) {
    batches += 1;
    const r = await sendOne(adds.slice(i, i + sz), updates.slice(i, i + sz), deletes.slice(i, i + sz));
    if (Array.isArray(r.addResults)) addResults.push(...r.addResults);
    if (Array.isArray(r.updateResults)) updateResults.push(...r.updateResults);
    if (Array.isArray(r.deleteResults)) deleteResults.push(...r.deleteResults);
  }
  return { addResults, updateResults, deleteResults, batches };
}

export async function addArcGisAttachment({
  featureServerUrl,
  layerId = 0,
  objectId,
  fileName,
  mimeType = 'image/jpeg',
  buffer,
  token,
}) {
  const fd = new FormData();
  fd.set('f', 'json');
  if (token) fd.set('token', token);
  fd.set('attachment', new Blob([buffer], { type: mimeType }), fileName);
  return fetchJson(`${cleanBase(featureServerUrl)}/${layerId}/${objectId}/addAttachment`, {
    method: 'POST',
    body: fd,
  });
}

export async function createArcGisReplica({
  featureServerUrl,
  replicaName = 'RGCS_REPLICA',
  layers = '0,1,2,3,4,5,6,7,8,9,10,11',
  token,
}) {
  const form = new URLSearchParams({
    f: 'json',
    replicaName,
    layers,
    syncModel: 'perReplica',
    dataFormat: 'json',
    async: 'true',
  });
  if (token) form.set('token', token);
  const start = await fetchJson(`${cleanBase(featureServerUrl)}/createReplica`, { method: 'POST', body: form });
  if (!start.statusUrl) return start;
  for (let i = 0; i < 20; i += 1) {
    const u = new URL(start.statusUrl);
    u.searchParams.set('f', 'json');
    if (token) u.searchParams.set('token', token);
    const st = await fetchJson(u.toString());
    if (st.status === 'Completed' || st.status === 'Failed') return st;
    await new Promise((r) => setTimeout(r, 150));
  }
  return { status: 'Pending', statusUrl: start.statusUrl };
}
