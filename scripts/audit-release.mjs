import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export function zipEntries(buffer) {
  let end = buffer.length - 22;
  for (; end >= Math.max(0, buffer.length - 65557); end--)
    if (buffer.readUInt32LE(end) === 0x06054b50) break;
  if (end < 0) throw new Error('ZIP directory not found');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  if (count === 65535 || offset === 0xffffffff) throw new Error('ZIP64 requires a separate audit');
  const result = [];
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid ZIP directory');
    const flags = buffer.readUInt16LE(offset + 8),
      method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20),
      nameSize = buffer.readUInt16LE(offset + 28);
    const extra = buffer.readUInt16LE(offset + 30),
      comment = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameSize).replaceAll('\\', '/');
    if (flags & 1 || name.startsWith('/') || name.split('/').includes('..'))
      throw new Error('Unsafe archive entry');
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('Invalid local ZIP entry');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const compressed = buffer.subarray(start, start + size);
    const bytes = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (!bytes) throw new Error('Unsupported ZIP compression');
    result.push({ name, bytes });
    offset += 46 + nameSize + extra + comment;
  }
  return result;
}

export function auditBytes(name, bytes, needles = []) {
  const value = bytes.toString('utf8');
  if (
    needles.some((needle) => bytes.includes(needle)) ||
    /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\\n]+[A-Za-z0-9+/]{30}/.test(
      value,
    ) ||
    /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/.test(value)
  )
    throw new Error('Private material found in ' + name);
}
function needles() {
  const result = [];
  if (existsSync('secrets/firebase-admin.json')) {
    const key = JSON.parse(readFileSync('secrets/firebase-admin.json', 'utf8'));
    result.push(Buffer.from(key.private_key.split('\n').find((line) => line.length >= 60)));
  }
  for (const file of [
    'secrets/android-release/partyup-release.p12',
    'secrets/android-release/signing-password.txt',
  ])
    if (existsSync(file)) {
      const bytes = readFileSync(file);
      result.push(file.endsWith('.txt') ? Buffer.from(bytes.toString('utf8').trim()) : bytes);
    }
  return result;
}
function privatePath(name, archive = false) {
  const path = name.replace(/^PartyUp-\d+\.\d+\.\d+-Server\//, '');
  return (
    /^(?:secrets|data|\.git|\.partyup-server|logs)\//.test(path) ||
    (!archive && /^(?:release|node_modules|test-results)\//.test(path)) ||
    /(?:^|\/)\.env(?:$|\.(?!example$|http\.example$))/.test(path) ||
    /(?:^|\/)(?:firebase-admin\.json|google-services\.json|GoogleService-Info\.plist)$/.test(
      path,
    ) ||
    /\.(?:p12|pfx|keystore|jks)$/.test(path)
  );
}
const args = process.argv.slice(2);
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const secrets = needles();
  if (args.includes('--staged')) {
    const files = execFileSync('git', ['ls-files', '--cached', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
    for (const file of files) {
      if (privatePath(file)) throw new Error('Private path in Git index: ' + file);
      auditBytes(
        file,
        execFileSync('git', ['show', ':' + file], { maxBuffer: 64 * 1024 * 1024 }),
        secrets,
      );
    }
    console.log(
      `Git index audit passed: ${files.length} files; no private credentials or local data.`,
    );
  }
  for (const file of args.filter((arg) => !arg.startsWith('--'))) {
    const bytes = readFileSync(file);
    if (/\.(zip|apk)$/i.test(file)) {
      const entries = zipEntries(bytes);
      for (const entry of entries) {
        if (privatePath(entry.name, true)) throw new Error('Private archive entry: ' + entry.name);
        auditBytes(file + ':' + entry.name, entry.bytes, secrets);
      }
      console.log(`Archive audit passed: ${file} (${entries.length} entries).`);
    } else {
      auditBytes(file, bytes, secrets);
      console.log('File audit passed: ' + file);
    }
  }
}
