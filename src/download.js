const fs = require('fs');
const crypto = require('crypto');

async function sha256File(file, signal) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 << 20 })) {
    if (signal?.aborted) throw new Error('Cancelled');
    hash.update(chunk);
  }
  return hash.digest('hex');
}

/**
 * Downloads `url` to `dest`, resuming from `dest.part` if a previous attempt was interrupted.
 * The file is only renamed to `dest` after its size and SHA-256 match.
 * onProgress(receivedBytes, totalBytes) is called as data arrives.
 */
async function download(url, dest, opts = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await downloadOnce(url, dest, opts);
    } catch (e) {
      // Network drops resume from the .part file; checksum, HTTP and cancel errors are final.
      const retryable = !opts.signal?.aborted && !/HTTP|Checksum/.test(e.message);
      if (!retryable || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function downloadOnce(url, dest, { size, sha256, onProgress, signal } = {}) {
  const part = dest + '.part';
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (size && have > size) {
    fs.rmSync(part);
    have = 0;
  }

  if (!size || have < size) {
    const headers = have ? { Range: `bytes=${have}-` } : {};
    const res = await fetch(url, { headers, signal, redirect: 'follow' });
    if (res.status === 200 && have) {
      have = 0; // server ignored Range; start over
    } else if (!res.ok) {
      throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
    }
    const total = size || have + Number(res.headers.get('content-length') || 0);
    const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
    try {
      onProgress?.(have, total);
      for await (const chunk of res.body) {
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        have += chunk.length;
        onProgress?.(have, total);
      }
    } finally {
      await new Promise((r) => out.end(r));
    }
  }

  if (size && fs.statSync(part).size !== size) {
    throw new Error(`Download incomplete (${fs.statSync(part).size} of ${size} bytes).`);
  }
  if (sha256) {
    const actual = await sha256File(part, signal);
    if (actual !== sha256) {
      fs.rmSync(part);
      throw new Error(`Checksum mismatch for ${url}. The partial file was deleted; try again.`);
    }
  }
  fs.renameSync(part, dest);
  return dest;
}

module.exports = { download };
