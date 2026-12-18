import fs from 'node:fs';
import path from 'node:path';

export class PhotoObjectStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    fs.mkdirSync(this.baseDir, { recursive: true });
    this.s3Endpoint = process.env.S3_ENDPOINT || null;
  }

  _safePath(id) {
    const clean = String(id).replace(/[^A-Za-z0-9._-]/g, '_');
    return path.join(this.baseDir, `${clean}.bin`);
  }

  async put(id, buffer, mimeType = 'image/jpeg') {
    const filePath = this._safePath(id);
    await fs.promises.writeFile(filePath, buffer);
    await fs.promises.writeFile(`${filePath}.meta.json`, JSON.stringify({ mimeType, sizeBytes: buffer.length }));
    return {
      key: id,
      sizeBytes: buffer.length,
      mimeType,
      backend: this.s3Endpoint ? 's3-staging-local' : 'filesystem',
    };
  }

  async get(id) {
    const filePath = this._safePath(id);
    if (!fs.existsSync(filePath)) return null;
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
    const filePath = this._safePath(id);
    for (const p of [filePath, `${filePath}.meta.json`]) {
      if (fs.existsSync(p)) await fs.promises.unlink(p);
    }
  }
}
