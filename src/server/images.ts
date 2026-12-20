import type { Asset, Command } from '../shared/types'
import { isProtectedMap } from '../shared/protectedMap'
import { inspectProtectedMap } from './protectedMap'
import { InputError, inspectImage } from '../shared/image-format'
export { InputError, inspectImage }
export const MiB = 1024 * 1024

function check(valid: unknown): asserts valid {
  if (!valid) throw new InputError('Choose a valid, static PNG, JPEG or WebP image.')
}

export async function readUpload(request: Request) {
  const params = new URL(request.url).searchParams
  const kind = params.get('kind')
  if (kind !== 'token' && kind !== 'art' && kind !== 'background') throw new InputError('Invalid image type.')
  const bundled = kind === 'background' && params.get('bundle') === '1'
  const max = kind === 'background' ? 20 * MiB : 5 * MiB
  let bytes = await readBytes(request, max + (bundled ? 131076 : 0))
  let edit:
    | { revision: number; command: Extract<Command, { type: 'environment' | 'importMap' | 'configure' }> }
    | undefined
  if (bundled) {
    check(bytes.length > 4)
    const length = new DataView(bytes.buffer).getUint32(0)
    check(length > 0 && length <= 131072 && 4 + length < bytes.length)
    const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)))
    check(
      Number.isSafeInteger(meta?.revision) &&
        ['environment', 'importMap', 'configure'].includes(meta.command?.type),
    )
    edit = meta
    bytes = bytes.subarray(4 + length)
    check(bytes.length <= 20 * MiB)
  }
  const shape =
    kind === 'background' && isProtectedMap(bytes) ? inspectProtectedMap(bytes) : inspectImage(bytes)
  if (kind === 'token' && shape.width !== shape.height)
    throw new InputError('Crop this portrait to a square first.')
  const asset: Asset = {
    ...shape,
    id: crypto.randomUUID(),
    kind,
    name: params.get('name')?.trim().slice(0, 80) || 'Image',
    color: params.get('color') || '',
    bytes: bytes.length,
    ownerId: null,
    unusedSince: Date.now(),
  }
  return { bytes, asset, edit }
}

async function readBytes(request: Request, max: number) {
  const declared = request.headers.get('content-length')
  const size = declared === null ? max : Number(declared)
  if (!Number.isSafeInteger(size) || size <= 0 || !request.body)
    throw new InputError('Select a nonempty image.')
  if (size > max) throw new InputError('This image exceeds the ' + max / MiB + ' MiB file limit.', 413)
  const buffer = new Uint8Array(size)
  const reader = request.body.getReader()
  let offset = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    check(offset + value.length <= size)
    buffer.set(value, offset)
    offset += value.length
  }
  check(declared === null || offset === size)
  return buffer.subarray(0, offset)
}
