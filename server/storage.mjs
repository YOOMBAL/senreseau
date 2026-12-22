import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/* ============================================================================
 * Stockage objet photos haute capacité (500 Go – 2 To+ / 5M+ photos)
 * - Mode S3 / MinIO natif (AWS Signature V4 en node:crypto, zéro dépendance)
 *   activé automatiquement si S3_ENDPOINT + S3_BUCKET + clés sont définis.
 * - Mode système de fichiers shardé sur 2 niveaux (ab/cd/<id>.bin) pour
 *   éviter la saturation de répertoire unique au-delà de 100 000 fichiers,
 *   avec lecture rétrocompatible des anciens fichiers plats.
 * ========================================================================== */

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function signAwsV4Request({ method, urlStr, region, service = 's3', accessKeyId, secretAccessKey, body = Buffer.alloc(0), contentType }) {
  const u = new URL(urlStr);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const canonicalUri = u.pathname
    .split('/')
    .map((seg) => encodeRfc3986(decodeURIComponent(seg)))
    .join('/') || '/';

  const headers = {
    host: u.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headers['content-type'] = contentType;

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${String(headers[k]).trim()}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method.toUpperCase(), canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export class PhotoObjectStore {
  constructor(baseDir, opts = {}) {
    this.baseDir = baseDir;
    this.s3Endpoint = (opts.s3Endpoint ?? process.env.S3_ENDPOINT ?? '').trim().replace(/\/+$/, '') || null;
    this.s3Bucket = (opts.s3Bucket ?? process.env.S3_BUCKET ?? '').trim() || null;
    this.s3Region = (opts.s3Region ?? process.env.S3_REGION ?? 'us-east-1').trim() || 'us-east-1';
    this.s3AccessKey = (opts.s3AccessKey ?? process.env.S3_ACCESS_KEY_ID ?? '').trim() || null;
    this.s3SecretKey = (opts.s3SecretKey ?? process.env.S3_SECRET_ACCESS_KEY ?? '').trim() || null;
    this.s3ForcePathStyle = String(opts.s3ForcePathStyle ?? process.env.S3_FORCE_PATH_STYLE ?? 'true') !== 'false';
    this.useS3 = Boolean(this.s3Endpoint && this.s3Bucket && this.s3AccessKey && this.s3SecretKey);
    this.backend = this.useS3 ? 's3-sigv4' : 'filesystem-sharded';
    if (!this.useS3) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  _cleanId(id) {
    return String(id).replace(/[^A-Za-z0-9._-]/g, '_');
  }

  _shardedPath(id) {
    const clean = this._cleanId(id);
    const h = sha256Hex(clean);
    return path.join(this.baseDir, h.slice(0, 2), h.slice(2, 4), `${clean}.bin`);
  }

  _legacyPath(id) {
    return path.join(this.baseDir, `${this._cleanId(id)}.bin`);
  }

  _s3ObjectUrl(id) {
    const clean = this._cleanId(id);
    const h = sha256Hex(clean);
    const key = `photos/${h.slice(0, 2)}/${h.slice(2, 4)}/${clean}`;
    if (this.s3ForcePathStyle) {
      return `${this.s3Endpoint}/${encodeURIComponent(this.s3Bucket)}/${key}`;
    }
    const u = new URL(this.s3Endpoint);
    u.hostname = `${this.s3Bucket}.${u.hostname}`;
    return `${u.toString().replace(/\/+$/, '')}/${key}`;
  }

  async put(id, buffer, mimeType = 'image/jpeg') {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (this.useS3) {
      const url = this._s3ObjectUrl(id);
      const headers = signAwsV4Request({
        method: 'PUT',
        urlStr: url,
        region: this.s3Region,
        accessKeyId: this.s3AccessKey,
        secretAccessKey: this.s3SecretKey,
        body: buf,
        contentType: mimeType,
      });
      const res = await fetch(url, { method: 'PUT', headers, body: buf });
      if (!res.ok) throw new Error(`Erreur S3 PUT (${res.status}) pour ${id}`);
      return { key: id, sizeBytes: buf.length, mimeType, backend: 's3-sigv4' };
    }
    const filePath = this._shardedPath(id);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, buf);
    await fs.promises.writeFile(`${filePath}.meta.json`, JSON.stringify({ mimeType, sizeBytes: buf.length }));
    return { key: id, sizeBytes: buf.length, mimeType, backend: 'filesystem-sharded' };
  }

  async get(id) {
    if (this.useS3) {
      const url = this._s3ObjectUrl(id);
      const headers = signAwsV4Request({
        method: 'GET',
        urlStr: url,
        region: this.s3Region,
        accessKeyId: this.s3AccessKey,
        secretAccessKey: this.s3SecretKey,
      });
      const res = await fetch(url, { method: 'GET', headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Erreur S3 GET (${res.status}) pour ${id}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      return { buffer, mimeType: res.headers.get('content-type') || 'image/jpeg' };
    }
    let filePath = this._shardedPath(id);
    if (!fs.existsSync(filePath)) {
      const legacy = this._legacyPath(id);
      if (!fs.existsSync(legacy)) return null;
      filePath = legacy;
    }
    const buffer = await fs.promises.readFile(filePath);
    let mimeType = 'image/jpeg';
    try {
      const meta = JSON.parse(await fs.promises.readFile(`${filePath}.meta.json`, 'utf8'));
      if (meta.mimeType) mimeType = meta.mimeType;
    } catch {
      // default mime
    }
    return { buffer, mimeType };
  }

  async delete(id) {
    if (this.useS3) {
      const url = this._s3ObjectUrl(id);
      const headers = signAwsV4Request({
        method: 'DELETE',
        urlStr: url,
        region: this.s3Region,
        accessKeyId: this.s3AccessKey,
        secretAccessKey: this.s3SecretKey,
      });
      await fetch(url, { method: 'DELETE', headers }).catch(() => {});
      return;
    }
    for (const base of [this._shardedPath(id), this._legacyPath(id)]) {
      for (const p of [base, `${base}.meta.json`]) {
        if (fs.existsSync(p)) await fs.promises.unlink(p).catch(() => {});
      }
    }
  }
}
