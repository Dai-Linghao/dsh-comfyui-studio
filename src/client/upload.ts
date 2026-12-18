/** Read a file's pixel size in the browser (image only) and report it to the
 * plugin so the workflow output size can default to the source image. Returns
 * the size text for display, or undefined when unreadable. */
export async function recordMediaSize(file: File, name: string): Promise<string | undefined> {
  try {
    const bitmap = await createImageBitmap(file)
    const width = bitmap.width
    const height = bitmap.height
    bitmap.close()
    await fetch('/comfyui/media-size', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, width, height }),
    }).catch(() => undefined)
    return `${width}×${height}`
  } catch {
    return undefined
  }
}

/** SHA-256 hex digest (pure JS — crypto.subtle needs a secure context, which a
 * LAN http origin is not). Uses the standard padding/compression; the input is
 * any byte array. */
function sha256Hex(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ])
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const len = data.length
  const total = len + 1 + (((56 - ((len + 1) % 64)) + 64) % 64) + 8
  const msg = new Uint8Array(total)
  msg.set(data)
  msg[len] = 0x80
  const bitLenLo = (len * 8) >>> 0
  const bitLenHi = Math.floor(len / 0x20000000)
  const dv = new DataView(msg.buffer)
  dv.setUint32(total - 8, bitLenHi)
  dv.setUint32(total - 4, bitLenLo)
  const w = new Uint32Array(64)
  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15]! >>> 7) | (w[i - 15]! << 25)) ^ ((w[i - 15]! >>> 18) | (w[i - 15]! << 14)) ^ (w[i - 15]! >>> 3)
      const s1 = ((w[i - 2]! >>> 17) | (w[i - 2]! << 15)) ^ ((w[i - 2]! >>> 19) | (w[i - 2]! << 13)) ^ (w[i - 2]! >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
    }
    let a = H[0]!, b = H[1]!, c = H[2]!, d = H[3]!, e = H[4]!, f = H[5]!, g = H[6]!, h = H[7]!
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0; H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0; H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0
  }
  let out = ''
  for (let i = 0; i < 8; i++) out += H[i]!.toString(16).padStart(8, '0')
  return out
}

/** `image.png` + hash → `image_3f9a2b1c0d.png`: keeps the name readable while
 * making it content-unique, so re-uploading the same file reuses the name. */
function renameWithHash(original: string, hash: string): string {
  const short = hash.slice(0, 10)
  const dot = original.lastIndexOf('.')
  const base = dot > 0 ? original.slice(0, dot) : original
  const ext = dot > 0 ? original.slice(dot) : ''
  return `${base}_${short}${ext}`
}

/** Upload a file with content-hash naming and dedup: same bytes → same file
 * name, and (for root uploads) the existing file is reused instead of creating
 * a duplicate. Returns the file name on the ComfyUI server. */
export async function uploadDedup(file: File, subfolder?: string): Promise<string> {
  const hash = sha256Hex(new Uint8Array(await file.arrayBuffer()))
  const dedup = subfolder === undefined || subfolder === ''
  if (dedup) {
    const lookup = await fetch('/comfyui/media-lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash }),
    }).then((response) => response.json() as Promise<{ ok?: boolean; found?: boolean; name?: string }>).catch(() => undefined)
    if (lookup !== undefined && lookup.ok === true && lookup.found === true && typeof lookup.name === 'string') {
      return lookup.name
    }
  }
  const renamed = new File([file], renameWithHash(file.name, hash), { type: file.type })
  const form = new FormData()
  form.append('image', renamed)
  if (!dedup) form.append('subfolder', subfolder)
  const response = await fetch('/comfyui/upload', { method: 'POST', body: form })
  const data = (await response.json()) as { ok?: boolean; name?: string; error?: string }
  if (data.ok !== true || typeof data.name !== 'string') throw new Error(data.error ?? 'upload failed')
  if (dedup) {
    await fetch('/comfyui/media-hash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash, name: data.name }),
    }).catch(() => undefined)
  }
  return data.name
}
