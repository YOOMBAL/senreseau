import http from 'node:http';

// Serveur HTTP ArcGIS REST FeatureServer mocké conforme au protocole Esri (tests & démo locale)
export function createMockArcGisServer(opts = {}) {
  const pageLimit = opts.maxRecordCount ?? 2;
  const validToken = 'mock-esri-token-rgcs';
  let nextOid = 100;
  let nextAttId = 1;
  const layers = new Map();
  const attachments = [];
  const jobs = new Map();

  // Seed initial sur couche 0 (Postes_HTA_BT)
  layers.set(0, [
    { OBJECTID: 1, GlobalID: '{11111111-1111-4111-8111-111111111111}', ID_POSTE: 'PST-ESRI-001', LIBELLE: 'Poste Plateau Indépendance', DELEGATION: 'Dakar', SD: 'SD Dakar Centre', TYPE_POSTE: 'Cabine maçonnée', x: -17.4321, y: 14.6672 },
    { OBJECTID: 2, GlobalID: '{22222222-2222-4222-8222-222222222222}', ID_POSTE: 'PST-ESRI-002', LIBELLE: 'Poste Almadies Zone 2', DELEGATION: 'Dakar', SD: 'SD Dakar Ouest', TYPE_POSTE: 'En loge', x: -17.5082, y: 14.7451 },
    { OBJECTID: 3, GlobalID: '{33333333-3333-4333-8333-333333333333}', ID_POSTE: 'PST-ESRI-003', LIBELLE: 'Poste Mbour Saly', DELEGATION: 'DRCO', SD: 'SD Mbour', TYPE_POSTE: 'Sur socle', x: -16.9932, y: 14.4425 },
  ]);

  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });

  const sendJson = (res, obj, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(obj));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '');
    const bodyBuf = req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);
    const bodyText = bodyBuf.toString('utf8');
    const params = new URLSearchParams(url.search);
    if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) {
      for (const [k, v] of new URLSearchParams(bodyText).entries()) params.set(k, v);
    }

    if (pathname.endsWith('/sharing/rest/oauth2/token')) {
      return sendJson(res, { access_token: validToken, expires_in: 7200, token_type: 'bearer' });
    }

    if (opts.requireToken) {
      const tok = params.get('token');
      if (tok !== validToken && !bodyText.includes(`name="token"\r\n\r\n${validToken}`)) {
        return sendJson(res, { error: { code: 499, message: 'Token Required' } }, 200);
      }
    }

    // /FeatureServer
    if (pathname.endsWith('/FeatureServer')) {
      return sendJson(res, {
        currentVersion: 11.3,
        serviceDescription: 'Senelec RGCS Staging FeatureServer (Mock local)',
        hasVersionedData: true,
        capabilities: 'Query,Create,Update,Delete,Uploads,Editing,Sync',
        maxRecordCount: pageLimit,
        syncEnabled: true,
        layers: [
          { id: 0, name: 'Postes_HTA_BT', geometryType: 'esriGeometryPoint' },
          { id: 1, name: 'Transformateurs', geometryType: 'esriGeometryPoint' },
          { id: 2, name: 'Tableaux_BT', geometryType: 'esriGeometryPoint' },
          { id: 3, name: 'Departs_BT', geometryType: 'esriGeometryPolyline' },
          { id: 4, name: 'Troncons_BT', geometryType: 'esriGeometryPolyline' },
          { id: 5, name: 'Supports_Niches', geometryType: 'esriGeometryPoint' },
          { id: 6, name: 'Coffrets', geometryType: 'esriGeometryPoint' },
          { id: 7, name: 'Branchements', geometryType: 'esriGeometryPolyline' },
          { id: 8, name: 'PDL', geometryType: 'esriGeometryPoint' },
          { id: 9, name: 'Compteurs', geometryType: 'esriGeometryPoint' },
          { id: 10, name: 'Eclairage_Public', geometryType: 'esriGeometryPoint' },
          { id: 11, name: 'Sources_Isolees', geometryType: 'esriGeometryPoint' },
        ],
      });
    }

    // /FeatureServer/createReplica
    if (pathname.endsWith('/FeatureServer/createReplica')) {
      const jobId = `job-${Date.now()}`;
      jobs.set(jobId, { status: 'Completed', replicaName: params.get('replicaName') || 'RGCS', responseType: 'esriReplicaResponseTypeData' });
      const addr = server.address();
      return sendJson(res, { statusUrl: `http://127.0.0.1:${addr.port}/FeatureServer/jobs/${jobId}` });
    }

    const jobMatch = pathname.match(/\/FeatureServer\/jobs\/([^/]+)$/);
    if (jobMatch) {
      return sendJson(res, jobs.get(jobMatch[1]) || { status: 'Failed' });
    }

    // /FeatureServer/:layer/:oid/addAttachment
    const attMatch = pathname.match(/\/FeatureServer\/(\d+)\/(\d+)\/addAttachment$/);
    if (attMatch) {
      const id = nextAttId++;
      attachments.push({ id, layerId: Number(attMatch[1]), objectId: Number(attMatch[2]), size: bodyBuf.length });
      return sendJson(res, { addAttachmentResult: { objectId: id, success: true } });
    }

    // /FeatureServer/:layer/applyEdits
    const editMatch = pathname.match(/\/FeatureServer\/(\d+)\/applyEdits$/);
    if (editMatch) {
      const layerId = Number(editMatch[1]);
      if (!layers.has(layerId)) layers.set(layerId, []);
      const store = layers.get(layerId);
      const adds = params.get('adds') ? JSON.parse(params.get('adds')) : [];
      const updates = params.get('updates') ? JSON.parse(params.get('updates')) : [];
      const addResults = adds.map((f) => {
        const oid = nextOid++;
        store.push({ ...f.attributes, OBJECTID: oid, x: f.geometry?.x, y: f.geometry?.y });
        return { objectId: oid, globalId: f.attributes?.GlobalID, success: true };
      });
      const updateResults = updates.map((f) => ({
        objectId: f.attributes?.OBJECTID,
        globalId: f.attributes?.GlobalID,
        success: true,
      }));
      return sendJson(res, { addResults, updateResults, deleteResults: [] });
    }

    // /FeatureServer/:layer/query
    const qMatch = pathname.match(/\/FeatureServer\/(\d+)\/query$/);
    if (qMatch) {
      const layerId = Number(qMatch[1]);
      const store = layers.get(layerId) || [];
      const offset = Number(params.get('resultOffset') || 0);
      const reqCount = Number(params.get('resultRecordCount') || pageLimit);
      const count = Math.min(reqCount, pageLimit);
      const slice = store.slice(offset, offset + count);
      const exceeded = offset + slice.length < store.length;
      const features = slice.map((r) => ({
        type: 'Feature',
        id: r.OBJECTID,
        geometry: { type: 'Point', coordinates: [r.x, r.y] },
        properties: { ...r },
      }));
      return sendJson(res, { type: 'FeatureCollection', exceededTransferLimit: exceeded, features });
    }

    // /FeatureServer/:layer (schema + codedValue domains)
    const layerMatch = pathname.match(/\/FeatureServer\/(\d+)$/);
    if (layerMatch) {
      return sendJson(res, {
        id: Number(layerMatch[1]),
        name: layerMatch[1] === '0' ? 'Postes_HTA_BT' : 'Compteurs',
        geometryType: 'esriGeometryPoint',
        globalIdField: 'GlobalID',
        objectIdField: 'OBJECTID',
        fields: [
          { name: 'OBJECTID', type: 'esriFieldTypeOID' },
          { name: 'GlobalID', type: 'esriFieldTypeGlobalID' },
          {
            name: 'typePoste',
            alias: 'Type de poste (Senelec SIG)',
            type: 'esriFieldTypeString',
            nullable: false,
            domain: {
              type: 'codedValue',
              codedValues: [
                { name: 'Aérien H61', code: 'Aérien H61' },
                { name: 'En loge', code: 'En loge' },
                { name: 'Sur socle', code: 'Sur socle' },
                { name: 'Cabine maçonnée', code: 'Cabine maçonnée' },
              ],
            },
          },
        ],
      });
    }

    sendJson(res, { error: { code: 404, message: `Route inconnue: ${pathname}` } }, 404);
  });

  return { server, layers, attachments };
}
