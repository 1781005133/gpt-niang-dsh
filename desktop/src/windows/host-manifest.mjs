import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {TextDecoder} from 'node:util';
import {createHash} from 'node:crypto';

export const MAX_MANIFEST_BYTES = 65536;
export const MAX_ASAR_HEADER_BYTES = 8 * 1024 * 1024;
const MAX_JSON_DEPTH = 128, MAX_JSON_VALUES = 1000000;
const require = createRequire(import.meta.url);
const bad = () => { throw Error('Invalid local DSH manifest'); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const own = (value, key) => Object.hasOwn(value, key);
const local = value => typeof value === 'string' && /^[a-z]:[\\/]/i.test(value)
  && path.win32.isAbsolute(value) && !/[\0\r\n]/.test(value);
const equalPath = (a, b) => typeof a === 'string' && typeof b === 'string'
  && path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();

// Electron virtualizes .asar paths. Use its existing raw-filesystem built-in,
// never toggle process.noAsar, import the archive, or load an archive's code.
function rawFilesystem(filesystem) {
  return filesystem === fs && process.versions.electron ? require('original-fs') : filesystem;
}
function add(a, b) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0
    || a > Number.MAX_SAFE_INTEGER - b) bad();
  return a + b;
}
function regular(stat, maximum = Number.MAX_SAFE_INTEGER) {
  if (!stat || typeof stat.isFile !== 'function' || !stat.isFile()
    || !Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > maximum) bad();
  return stat;
}
function sameStat(left, right) {
  regular(left); regular(right);
  for (const key of ['size', 'dev', 'ino', 'mtimeMs', 'ctimeMs']) {
    if (key in left || key in right) {
      if (left[key] !== right[key]) bad();
    }
  }
}
function noLink(filesystem, file, directory = false) {
  // Retain the original readFile-only injected adapter used by the pure legacy
  // tests. Production Node/original-fs always implements lstat and bounded fd IO.
  if (typeof filesystem.lstatSync !== 'function') return;
  const stat = filesystem.lstatSync(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) bad();
}
function probe(filesystem, file) {
  try {
    return typeof filesystem.lstatSync === 'function' ? filesystem.lstatSync(file) : filesystem.statSync(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}
function readExact(filesystem, fd, length, position) {
  const bytes = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const count = filesystem.readSync(fd, bytes, done, length - done, add(position, done));
    if (!Number.isSafeInteger(count) || count <= 0 || count > length - done) bad();
    done += count;
  }
  return bytes;
}
function stable(filesystem, fd, file, before) {
  sameStat(before, filesystem.fstatSync(fd));
  sameStat(before, filesystem.statSync(file));
  if (!equalPath(filesystem.realpathSync(file), file)) bad();
}
function hasFdIo(filesystem) {
  return ['openSync', 'readSync', 'fstatSync', 'closeSync'].every(key => typeof filesystem[key] === 'function');
}

// JSON.parse silently overwrites duplicate keys and replaces malformed UTF-8.
// Validate the bounded text first, including decoded-key duplicates at every
// nesting level, finite numbers, scalar strings, and strict JSON whitespace.
function strictJson(bytes, allowBom = false) {
  let text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  if (allowBom && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let index = 0, values = 0;
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  const space = () => { while (index < text.length && [32, 9, 10, 13].includes(text.charCodeAt(index))) index++; };
  function string() {
    const start = index++;
    while (index < text.length) {
      const code = text.charCodeAt(index++);
      if (code === 34) {
        const result = JSON.parse(text.slice(start, index));
        if (!result.isWellFormed()) bad();
        return result;
      }
      if (code < 32) bad();
      if (code === 92) {
        const escape = text[index++];
        if (escape === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(index, index + 4))) bad();
          index += 4;
        } else if (!['"', '\\', '/', 'b', 'f', 'n', 'r', 't'].includes(escape)) bad();
      }
    }
    bad();
  }
  function value(depth) {
    if (depth > MAX_JSON_DEPTH || ++values > MAX_JSON_VALUES) bad();
    space();
    const char = text[index];
    if (char === '"') { string(); return; }
    if (char === '{') {
      index++; space(); const keys = new Set();
      if (text[index] === '}') { index++; return; }
      for (;;) {
        if (text[index] !== '"') bad();
        const key = string(); if (keys.has(key)) bad(); keys.add(key);
        space(); if (text[index++] !== ':') bad(); value(depth + 1); space();
        const end = text[index++]; if (end === '}') return; if (end !== ',') bad(); space();
      }
    }
    if (char === '[') {
      index++; space(); if (text[index] === ']') { index++; return; }
      for (;;) {
        value(depth + 1); space(); const end = text[index++]; if (end === ']') return; if (end !== ',') bad();
      }
    }
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, index)) { index += literal.length; return; }
    }
    number.lastIndex = index; const match = number.exec(text);
    if (!match || !Number.isFinite(Number(match[0]))) bad();
    index = number.lastIndex;
  }
  value(0); space(); if (index !== text.length) bad();
  return JSON.parse(text);
}
function unpackedManifest(filesystem, file, stat, injected) {
  regular(stat, MAX_MANIFEST_BYTES); noLink(filesystem, file);
  if (!hasFdIo(filesystem)) {
    if (!injected || ['openSync', 'readSync', 'fstatSync', 'closeSync'].some(key => key in filesystem)) bad();
    const bytes = filesystem.readFileSync(file);
    if (!Buffer.isBuffer(bytes) || bytes.length <= 0 || bytes.length > MAX_MANIFEST_BYTES) bad();
    return strictJson(bytes, true);
  }
  if (!equalPath(filesystem.realpathSync(file), file)) bad();
  const fd = filesystem.openSync(file, 'r');
  try {
    const before = regular(filesystem.fstatSync(fd), MAX_MANIFEST_BYTES); sameStat(stat, before);
    const bytes = readExact(filesystem, fd, before.size, 0); stable(filesystem, fd, file, before);
    return strictJson(bytes, true);
  } finally { filesystem.closeSync(fd); }
}
function packedManifest(filesystem, file) {
  if (!hasFdIo(filesystem)) bad();
  noLink(filesystem, file);
  if (!equalPath(filesystem.realpathSync(file), file)) bad();
  const stat = regular(filesystem.statSync(file));
  const fd = filesystem.openSync(file, 'r');
  try {
    const before = regular(filesystem.fstatSync(fd)); sameStat(stat, before);
    if (before.size < 16) bad();
    const prefix = readExact(filesystem, fd, 8, 0), headerBytes = prefix.readUInt32LE(4);
    if (prefix.readUInt32LE(0) !== 4 || headerBytes < 8 || headerBytes > MAX_ASAR_HEADER_BYTES
      || headerBytes % 4 !== 0 || add(8, headerBytes) > before.size) bad();
    const header = readExact(filesystem, fd, headerBytes, 8), jsonBytes = header.readUInt32LE(4);
    if (header.readUInt32LE(0) !== headerBytes - 4 || jsonBytes <= 0
      || add(8, Math.ceil(jsonBytes / 4) * 4) !== headerBytes) bad();
    for (let pos = add(8, jsonBytes); pos < headerBytes; pos++) if (header[pos] !== 0) bad();
    const table = strictJson(header.subarray(8, add(8, jsonBytes)));
    if (!plain(table) || !own(table, 'files') || !plain(table.files) || !own(table.files, 'package.json')) bad();
    const entry = table.files['package.json'];
    if (!plain(entry) || Object.keys(entry).some(key => !['size', 'offset', 'executable', 'integrity'].includes(key))
      || !own(entry, 'size') || !own(entry, 'offset') || !Number.isSafeInteger(entry.size)
      || entry.size <= 0 || entry.size > MAX_MANIFEST_BYTES
      || typeof entry.offset !== 'string' || !/^(?:0|[1-9][0-9]{0,15})$/.test(entry.offset)
      || own(entry, 'executable') && typeof entry.executable !== 'boolean') bad();
    const offset = Number(entry.offset), start = add(add(8, headerBytes), offset), end = add(start, entry.size);
    if (end > before.size) bad();
    const bytes = readExact(filesystem, fd, entry.size, start);
    if (own(entry, 'integrity')) {
      const integrity = entry.integrity;
      if (!plain(integrity) || Object.keys(integrity).length !== 4
        || !['algorithm', 'hash', 'blockSize', 'blocks'].every(key => own(integrity, key))
        || integrity.algorithm !== 'SHA256' || typeof integrity.hash !== 'string' || !/^[a-f0-9]{64}$/i.test(integrity.hash)
        || !Number.isSafeInteger(integrity.blockSize) || integrity.blockSize <= 0
        || !Array.isArray(integrity.blocks) || integrity.blocks.length !== Math.ceil(bytes.length / integrity.blockSize)
        || integrity.blocks.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash))) bad();
      const digest = chunk => createHash('sha256').update(chunk).digest('hex');
      if (digest(bytes) !== integrity.hash.toLowerCase()) bad();
      for (let block = 0; block < integrity.blocks.length; block++) {
        const from = block * integrity.blockSize, to = Math.min(bytes.length, add(from, integrity.blockSize));
        if (digest(bytes.subarray(from, to)) !== integrity.blocks[block].toLowerCase()) bad();
      }
    }
    stable(filesystem, fd, file, before);
    return strictJson(bytes, true);
  } finally { filesystem.closeSync(fd); }
}

function packedOnlyWhenAbsent(io, resources, app, file) {
  if (probe(io, app) || probe(io, file)) bad();
  const result = packedManifest(io, path.win32.join(resources, 'app.asar'));
  // A layout appearing during the read cannot silently bypass its identity.
  if (probe(io, app) || probe(io, file)) bad();
  if (typeof io.lstatSync === 'function') noLink(io, resources, true);
  return result;
}

export function readDshManifest(image, filesystem = fs) {
  if (!local(image)) bad();
  const io = rawFilesystem(filesystem), resources = path.win32.join(path.win32.dirname(image), 'resources');
  const app = path.win32.join(resources, 'app'), file = path.win32.join(app, 'package.json');
  // Unpacked is authoritative. Only absent app AND absent manifest permit packed.
  // Wrong identity, invalid JSON, permission/type/link/read errors never fall back.
  if (typeof io.lstatSync === 'function') {
    noLink(io, resources, true);
    const appStat = probe(io, app);
    if (appStat) {
      if (appStat.isSymbolicLink() || !appStat.isDirectory()) bad();
      return unpackedManifest(io, file, io.statSync(file), filesystem !== fs);
    }
    return packedOnlyWhenAbsent(io, resources, app, file);
  }
  // Compatibility for the existing explicitly injected, readFile-only test adapter.
  let stat;
  try { stat = io.statSync(file); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  if (stat) return unpackedManifest(io, file, stat, filesystem !== fs);
  if (probe(io, app)) bad();
  return packedOnlyWhenAbsent(io, resources, app, file);
}

export function manifestHasDshIdentity(value, name, appId) {
  return plain(value) && own(value, 'name') && own(value, 'dshDesktopAppId')
    && value.name === name && value.dshDesktopAppId === appId;
}
