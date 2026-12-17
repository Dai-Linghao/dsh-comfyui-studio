/**
 * Media proxy: serves generated ComfyUI files to the browser through the
 * same-origin route /comfyui/media?prompt=&node=&index=, so the client never
 * talks to the ComfyUI server directly (no CORS, no mixed content, no key in
 * the browser) and remote installs work unchanged.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ComfyUIClient } from './comfyui.js'
import { guessContentType } from './comfyui.js'
import type { ComfyUIMediaRef } from './comfyui.js'
import { errorMessage, sendJson } from './http.js'
import type { ComfyUIRuntime } from './tools.js'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { OutputError, outputRelativePath, outputRoot, outputVersion, safeOutputPath } from './output.js'

/**
 * Relay one ComfyUI /view download to the browser in streaming fashion.
 * Browser <audio>/<video> players seek with `Range: bytes=…` requests; without
 * 206 + Content-Range support the seekable range stays empty (progress bar
 * snaps back) and long audio's duration can be mis-derived. ComfyUI's /view
 * handles Range natively, so re-emit its status/headers and pipe the body
 * through — a 206 pass-through costs nothing extra.
 */
async function relayViewStream(
  client: ComfyUIClient,
  ref: ComfyUIMediaRef,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const requestMethod: 'GET' | 'HEAD' = request.method === 'HEAD' ? 'HEAD' : 'GET'
  const { status, headers, body } = await client.fetchViewStreamed(ref, request.headers.range, requestMethod)
  const head: Record<string, string | number> = {
    'content-type': headers.get('content-type') ?? guessContentType(ref.filename),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
  }
  const contentLength = headers.get('content-length')
  if (contentLength !== null) head['content-length'] = contentLength
  const contentRange = headers.get('content-range')
  if (contentRange !== null) head['content-range'] = contentRange
  response.writeHead(status, head)
  if (requestMethod === 'HEAD' || body === null) {
    response.end()
    return
  }
  await pipeline(Readable.fromWeb(body), response)
}

/** Stream the actual configured output file, independent of ComfyUI history,
 * with Range/HEAD support and no stale browser cache after external changes. */
async function relayLocalOutput(runtime: ComfyUIRuntime, ref: ComfyUIMediaRef, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const root = await outputRoot(runtime.getConfig().outputDir)
  const path = outputRelativePath(ref.subfolder === '' ? ref.filename : `${ref.subfolder}/${ref.filename}`)
  const file = await safeOutputPath(root, path)
  // O_NOFOLLOW is available on Unix; on Windows the component-by-component
  // lstat/realpath checks also reject junctions. Validate the opened handle's
  // identity before transmitting any bytes.
  const handle = await open(file.target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = await handle.stat()
    const checked = await safeOutputPath(root, path)
    if (!stat.isFile() || outputVersion(root, path, stat) !== outputVersion(root, path, checked.stat)) {
      throw new OutputError('文件已改变，请刷新 / File changed; refresh', 409)
    }
    const size = stat.size
    let start = 0
    let end = size - 1
    let status = 200
    const headers: Record<string, string | number> = {
      'content-type': guessContentType(ref.filename),
      'cache-control': 'no-store', 'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
      'content-disposition': `${new URL(request.url ?? '/', 'http://localhost').searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(ref.filename)}`,
    }
    const range = request.headers.range
    if (range !== undefined) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match === null || (match[1] === '' && match[2] === '')) {
        response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` }); response.end(); return
      }
      if (match[1] === '') {
        const suffix = Number(match[2])
        start = Math.max(0, size - suffix)
        if (!Number.isSafeInteger(suffix) || suffix <= 0) start = size
      } else {
        start = Number(match[1])
        if (match[2] !== '') end = Math.min(end, Number(match[2]))
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
        response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` }); response.end(); return
      }
      status = 206
      headers['content-range'] = `bytes ${start}-${end}/${size}`
    }
    headers['content-length'] = Math.max(0, end - start + 1)
    response.writeHead(status, headers)
    if (request.method === 'HEAD' || size === 0) response.end()
    else await pipeline(handle.createReadStream({ start, end, autoClose: false }), response)
  } finally { await handle.close() }
}

/** Validate references before either a local read or a remote proxy call.
 * Input/temp retain their existing ComfyUI-only preview/upload behavior. */
async function relayMedia(runtime: ComfyUIRuntime, ref: ComfyUIMediaRef, request: IncomingMessage, response: ServerResponse): Promise<void> {
  outputRelativePath(ref.subfolder === '' ? ref.filename : `${ref.subfolder}/${ref.filename}`)
  if (!['output', 'input', 'temp', ''].includes(ref.type)) throw new OutputError('无效的媒体类型 / Invalid media type')
  if ((ref.type === 'output' || ref.type === '') && runtime.getConfig().outputDir !== '') {
    await relayLocalOutput(runtime, ref, request, response)
  } else {
    await relayViewStream(runtime.createClient(await runtime.getApiKey()), ref, request, response)
  }
}
function proxyErrorStatus(error: unknown): number {
  if (error instanceof OutputError) return error.status
  return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 502
}

/**
 * Mount the media proxy route on the host web server.
 * @returns the disposer, or undefined when no web server is present.
 */
export function mountComfyUIProxy(ctx: Context, runtime: ComfyUIRuntime): (() => void) | undefined {
  const webServer = ctx.get('webServer') as {
    register(route: { kind: string; path: string; handler(request: IncomingMessage, response: ServerResponse): void | Promise<void> }): () => void
  } | undefined
  if (webServer === undefined) return undefined

  return webServer.register({
    kind: 'exact',
    path: '/comfyui/media',
    handler: async (request, response) => {
      runtime.hostHint.record(request)
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendJson(response, 405, { error: 'method not allowed' })
        return
      }
      const url = new URL(request.url ?? '/', 'http://localhost')
      const prompt = url.searchParams.get('prompt')
      const node = url.searchParams.get('node')
      const indexText = url.searchParams.get('index')
      const file = url.searchParams.get('file')
      if (file !== null) {
        // Direct file lookup (e.g. job preview_output thumbnails).
        const ref = { filename: file, subfolder: url.searchParams.get('subfolder') ?? '', type: url.searchParams.get('type') ?? 'output' }
        try {
          await relayMedia(runtime, ref, request, response)
        } catch (error) {
          if (response.headersSent) {
            // Headers already on the wire (mid-stream failure, e.g. the
            // browser closed the tab): just close, no error JSON possible.
            response.end()
          } else {
            sendJson(response, proxyErrorStatus(error), { error: errorMessage(error) })
          }
        }
        return
      }
      if (prompt === null || node === null || indexText === null) {
        sendJson(response, 400, { error: 'prompt, node, and index query parameters are required (or file + subfolder + type)' })
        return
      }
      const index = Number(indexText)
      if (!Number.isInteger(index) || index < 0) {
        sendJson(response, 400, { error: 'index must be a non-negative integer' })
        return
      }
      try {
        const client = runtime.createClient(await runtime.getApiKey())
        const entry = await client.getHistory(prompt)
        const outputs = entry?.outputs ?? {}
        const nodeOutput = outputs[node]
        const collections: Array<Array<{ filename: string; subfolder: string; type: string }> | undefined> = [
          nodeOutput?.images,
          nodeOutput?.videos,
          nodeOutput?.gifs,
          nodeOutput?.audio,
        ]
        let ref = collections
          .flatMap((items) => items ?? [])
          [index]
        if (ref === undefined) {
          // ComfyUI's /history is in-memory: a server restart or a "clear
          // history" click drops the entry and this lookup fails even though
          // the file is still on disk. The plugin's own asset index keeps the
          // file reference for every run it submitted, so fall back to it —
          // this is what keeps older chat cards (whose URLs were minted before
          // the proxy addressed files directly) from going blank.
          const archived = await runtime.listAssets()
          const item = archived
            .find((asset) => asset.promptId === prompt)
            ?.media.find((entry) => entry.node === node && entry.index === index)
          if (item === undefined) {
            sendJson(response, 404, { error: `no media item ${node}[${index}] for prompt ${prompt} (history evicted and not in the asset index)` })
            return
          }
          ref = { filename: item.filename, subfolder: item.subfolder, type: item.type }
        }
        await relayMedia(runtime, ref, request, response)
      } catch (error) {
        if (response.headersSent) {
          // Headers already on the wire (mid-stream failure): close quietly.
          response.end()
        } else {
          sendJson(response, proxyErrorStatus(error), { error: errorMessage(error) })
        }
      }
    },
  })
}
