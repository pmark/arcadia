import { closeSync, constants as fsConstants, fstatSync, openSync, readSync } from "node:fs";
import { constants, zstdDecompressSync } from "node:zlib";

// A compressed rollout must be decoded from its start before we can take its tail.
const CODEX_ARCHIVE_WINDOW_LOG = 26;
export const CODEX_ARCHIVE_LIMIT = 2 ** CODEX_ARCHIVE_WINDOW_LOG;
const TOO_BIG = "This saved Codex conversation is too large to open.";
const DAMAGED = "This saved Codex conversation file is damaged.";

// Node's decoder stops at the first frame and can return partial output for an incomplete frame.
// Find complete frame boundaries (RFC 8878); let the decoder validate the contents and checksum.
function* framesOf(input: Buffer): Generator<Buffer> {
  let offset = 0;
  while (offset < input.length) {
    const start = offset;
    if (offset + 4 > input.length) throw new Error(DAMAGED);
    const magic = input.readUInt32LE(offset);
    offset += 4;
    if ((magic & 0xfffffff0) === 0x184d2a50 && offset + 4 <= input.length) {
      offset += 4 + input.readUInt32LE(offset);
      if (offset > input.length) throw new Error(DAMAGED);
      continue;
    }
    if (magic !== 0xfd2fb528 || offset >= input.length) throw new Error(DAMAGED);
    const descriptor = input[offset++];
    const singleSegment = (descriptor & 0x20) !== 0;
    offset += (singleSegment ? 0 : 1) + [0, 1, 2, 4][descriptor & 3]
      + [singleSegment ? 1 : 0, 2, 4, 8][descriptor >> 6];
    while (true) {
      if (offset + 3 > input.length) throw new Error(DAMAGED);
      const block = input.readUIntLE(offset, 3);
      const type = (block >> 1) & 3;
      if (type === 3) throw new Error(DAMAGED);
      offset += 3 + (type === 1 ? 1 : block >> 3);
      if (block & 1) break;
    }
    if (descriptor & 4) offset += 4;
    if (offset > input.length) throw new Error(DAMAGED);
    yield input.subarray(start, offset);
  }
}

export function readCompressedRolloutTail(file: string, limit: number): { buffer: Buffer; truncated: boolean } {
  let fd: number | undefined;
  let input: Buffer;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(DAMAGED);
    if (stat.size > CODEX_ARCHIVE_LIMIT) throw new Error(TOO_BIG);
    input = Buffer.alloc(stat.size);
    if (readSync(fd, input, 0, input.length, 0) !== input.length) throw new Error(DAMAGED);
  } catch (error) {
    if (fd !== undefined) throw error;
    throw new Error("The saved Codex conversation file couldn't be read.", { cause: error });
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  // Keep only the last `limit` bytes, wrapping at the end of the buffer.
  const tail = Buffer.alloc(limit);
  let size = 0;
  let hasFrame = false;
  try {
    for (const frame of framesOf(input)) {
      hasFrame = true;
      const chunk = zstdDecompressSync(frame, {
        maxOutputLength: Math.max(1, CODEX_ARCHIVE_LIMIT - size),
        params: { [constants.ZSTD_d_windowLogMax]: CODEX_ARCHIVE_WINDOW_LOG }
      });
      size += chunk.length;
      if (size > CODEX_ARCHIVE_LIMIT) throw new Error(TOO_BIG);
      const kept = chunk.subarray(-limit);
      const start = (size - kept.length) % limit;
      const first = kept.copy(tail, start);
      kept.copy(tail, 0, first);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof Error && error.message === TOO_BIG) throw error;
    throw new Error(code === "ERR_BUFFER_TOO_LARGE" || code === "ZSTD_error_frameParameter_windowTooLarge" ? TOO_BIG : DAMAGED, { cause: error });
  }
  if (!hasFrame) throw new Error(DAMAGED);
  if (size <= limit) return { buffer: tail.subarray(0, size), truncated: false };
  const end = size % limit;
  return { buffer: Buffer.concat([tail.subarray(end), tail.subarray(0, end)], limit), truncated: true };
}
