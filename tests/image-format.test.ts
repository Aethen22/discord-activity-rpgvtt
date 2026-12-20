import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import { InputError, inspectImage } from '../src/shared/image-format'

// These are container fixtures. The browser decodes pixels separately.
function pngChunk(type: string, payload = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + payload.length)
  chunk.writeUInt32BE(payload.length)
  chunk.write(type, 4)
  payload.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

test('PNG requires one header, verified chunks, nonempty image data and a final end marker', () => {
  const signature = Buffer.from('89504e470d0a1a0a', 'hex')
  const header = pngChunk('IHDR', Buffer.from('00000003000000020802000000', 'hex'))
  const pixels = pngChunk('IDAT', Buffer.of(1, 2, 3))
  const end = pngChunk('IEND')
  const parse = (...chunks: Buffer[]) => inspectImage(Buffer.concat([signature, ...chunks]))
  assert.deepEqual(parse(header, pngChunk('IDAT'), pixels, end), { width: 3, height: 2, mime: 'image/png' })
  assert.throws(() => parse(header, header, pixels, end), InputError)
  assert.throws(() => parse(header, pngChunk('acTL'), pixels, end), InputError)
  assert.throws(() => parse(header, pngChunk('IDAT'), end), InputError)
  assert.throws(() => parse(header, pixels, end, end), InputError)
  assert.throws(() => parse(header, pixels), /Truncated PNG/)
  assert.throws(() => parse(header, pixels.subarray(0, -1)), InputError)
})

const jpegFrame = 'ffffc0000b080002000301011100'
const jpegScan = 'ffda0008010100003f00'
const jpeg = (payload: string) => inspectImage(Buffer.from('ffd8' + payload, 'hex'))

test('JPEG parses fill bytes, escaped data, restart markers and multiple scans', () => {
  const scan = jpegScan + '10ff00ffd0ffd720'
  assert.deepEqual(jpeg(jpegFrame + scan + scan + 'ffd9'), { width: 3, height: 2, mime: 'image/jpeg' })
  assert.throws(() => jpeg(jpegFrame + jpegScan + 'ffd9'), InputError)
  assert.throws(() => jpeg(jpegFrame + scan + 'ffd900'), InputError)
  assert.throws(() => jpeg(jpegFrame + scan), /Truncated JPEG/)
  assert.throws(() => jpeg(jpegFrame + jpegFrame + scan + 'ffd9'), InputError)
  assert.throws(() => jpeg(jpegFrame + 'ffd9'), InputError)
  assert.throws(() => jpeg(scan + 'ffd9'), InputError)
  assert.throws(() => jpeg(jpegFrame + 'ffe0ffff'), InputError)
  assert.throws(() => jpeg(jpegFrame.replace('0003', '2001') + scan + 'ffd9'), { status: 413 })
})

function webp(...chunks: [string, string][]) {
  const body = Buffer.concat(
    chunks.map(([name, hex]) => {
      const data = Buffer.from(hex, 'hex')
      const header = Buffer.alloc(8)
      header.write(name)
      header.writeUInt32LE(data.length, 4)
      return Buffer.concat([header, data, Buffer.alloc(data.length % 2)])
    }),
  )
  const riff = Buffer.from('RIFF0000WEBP')
  riff.writeUInt32LE(body.length + 4, 4)
  return inspectImage(Buffer.concat([riff, body]))
}

test('WebP checks both frame encodings, dimensions, chunk padding and animation flags', () => {
  const lossless: [string, string] = ['VP8L', '2f0240000000']
  const lossy: [string, string] = ['VP8 ', '0000009d012a0300020000']
  const extended: [string, string] = ['VP8X', '00000000020000010000']
  const expected = { width: 3, height: 2, mime: 'image/webp' }
  assert.deepEqual(webp(lossless), expected)
  assert.deepEqual(webp(extended, lossy), expected)
  assert.throws(() => webp(lossy, lossless), InputError)
  assert.throws(() => webp(['VP8X', '02000000020000010000'], lossy), InputError)
  assert.throws(() => webp(['VP8X', '00000000030000010000'], lossy), InputError)
  assert.throws(() => webp(extended, ['ANIM', '000000000000'], lossless), InputError)
  assert.throws(() => webp(extended, ['ANMF', '00'], lossy), InputError)
})
