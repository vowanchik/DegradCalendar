import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

test(
  'Windows update helper rejects corruption, replaces the EXE in place and preserves user files',
  { skip: process.platform !== 'win32' },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'PartyUp update helper '));
    const updates = join(directory, 'updates');
    mkdirSync(updates);
    const target = join(directory, 'PartyUp.exe'),
      source = join(updates, 'PartyUp-update.exe');
    const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    try {
      for (const [file, version] of [
        [target, '0.3.2'],
        [source, '0.4.0'],
      ]) {
        const cs = file + '.cs';
        writeFileSync(
          cs,
          `using System.Reflection; using System.IO; [assembly: AssemblyProduct("PartyUp")] [assembly: AssemblyFileVersion("${version}.0")] [assembly: AssemblyInformationalVersion("${version}")] public class Program { public static void Main() { File.WriteAllText(Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "launched.txt"), "OK"); } }`,
        );
        const result = spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            '$ErrorActionPreference="Stop"; Add-Type -Path $env:PARTYUP_UPDATE_CS -OutputAssembly $env:PARTYUP_UPDATE_EXE -OutputType ConsoleApplication',
          ],
          {
            env: { ...process.env, PARTYUP_UPDATE_CS: cs, PARTYUP_UPDATE_EXE: file },
            encoding: 'utf8',
          },
        );
        assert.equal(result.status, 0, result.stderr);
      }
      const before = hash(target),
        expected = hash(source);
      copyFileSync(
        resolve(import.meta.dirname, '../desktop/install-update.ps1'),
        join(updates, 'install-update.ps1'),
      );
      writeFileSync(join(directory, 'user-data.txt'), 'preserve sessions and preferences');
      const config = join(updates, 'pending.json');
      const metadata = {
        target,
        source,
        version: '0.4.0',
        sha256: '0'.repeat(64),
        processId: 2147483647,
      };
      const run = () =>
        spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            join(updates, 'install-update.ps1'),
            '-Config',
            config,
          ],
          { encoding: 'utf8', timeout: 65000 },
        );
      writeFileSync(config, JSON.stringify(metadata));
      assert.equal(run().status, 1);
      assert.equal(hash(target), before);
      metadata.sha256 = expected;
      writeFileSync(config, JSON.stringify(metadata));
      const result = run();
      assert.equal(result.status, 0, result.stderr);
      assert.equal(hash(target), expected);
      assert.equal(hash(target + '.partyup-backup'), before);
      assert.equal(
        readFileSync(join(directory, 'user-data.txt'), 'utf8'),
        'preserve sessions and preferences',
      );
      for (let i = 0; i < 30 && !existsSync(join(directory, 'launched.txt')); i++)
        await new Promise((done) => setTimeout(done, 100));
      assert.equal(readFileSync(join(directory, 'launched.txt'), 'utf8'), 'OK');
      const repeated = run();
      assert.equal(repeated.status, 0, repeated.stderr);
    } finally {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
);
