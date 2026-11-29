import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test(
  'explicitly signed Windows packaging fails before building without a certificate',
  { skip: process.platform !== 'win32' },
  () => {
    const env = { ...process.env };
    for (const key of ['WIN_CSC_LINK', 'CSC_LINK', 'PARTYUP_WINDOWS_CERT_SHA1']) delete env[key];
    const result = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        'scripts/package-windows.ps1',
        '-Signed',
      ],
      { cwd: resolve(import.meta.dirname, '..'), env, encoding: 'utf8' },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No publisher certificate configured/);
    assert.doesNotMatch(result.stdout, /vite|electron-builder/);
  },
);

test(
  'optional signature verification rejects an unsigned executable',
  { skip: process.platform !== 'win32' },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'partyup-unsigned-'));
    const file = join(directory, 'unsigned.exe');
    writeFileSync(file, 'MZ - deliberately unsigned test fixture');
    try {
      const result = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          'scripts/verify-windows-signature.ps1',
          '-Paths',
          file,
        ],
        { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' },
      );
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Publisher signature is not valid/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  'Windows release validation supports unsigned applications',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'partyup-release-validation-'));
    const scriptDirectory = join(directory, 'scripts');
    const releaseDirectory = join(directory, 'release');
    mkdirSync(scriptDirectory);
    mkdirSync(releaseDirectory);
    const file = join(releaseDirectory, 'PartyUp-0.3.1-Windows.exe');
    const source = join(directory, 'fixture.cs');
    writeFileSync(
      source,
      `using System.Reflection;
[assembly: AssemblyProduct("PartyUp")]
[assembly: AssemblyVersion("0.3.1.0")]
[assembly: AssemblyFileVersion("0.3.1.0")]
[assembly: AssemblyInformationalVersion("0.3.1")]
public class Program { public static void Main() {} }
`,
    );
    const run = (script, ...args) =>
      spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          join(scriptDirectory, script),
          ...args,
        ],
        { cwd: directory, encoding: 'utf8' },
      );
    try {
      const compilation = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          '$ErrorActionPreference = "Stop"; Add-Type -Path $env:PARTYUP_FIXTURE_SOURCE -OutputAssembly $env:PARTYUP_FIXTURE_EXE -OutputType ConsoleApplication',
        ],
        {
          env: { ...process.env, PARTYUP_FIXTURE_SOURCE: source, PARTYUP_FIXTURE_EXE: file },
          encoding: 'utf8',
        },
      );
      assert.equal(compilation.status, 0, compilation.stderr);
      for (const script of ['publish-release.ps1', 'verify-windows-metadata.ps1'])
        copyFileSync(
          resolve(import.meta.dirname, '..', 'scripts', script),
          join(scriptDirectory, script),
        );
      const names = [
        'PartyUp-0.3.1-Windows.exe',
        'PartyUp-0.3.1-Android.apk',
        'PartyUp-0.3.1-Server.zip',
      ];
      for (const name of names.slice(1))
        writeFileSync(join(releaseDirectory, name), 'release asset fixture');
      writeFileSync(
        join(releaseDirectory, 'SHA256SUMS.txt'),
        names
          .map(
            (name) =>
              `${createHash('sha256')
                .update(readFileSync(join(releaseDirectory, name)))
                .digest('hex')}  ${name}`,
          )
          .join('\n') + '\n',
      );

      await t.test(
        'a valid unsigned executable passes publication preflight without network access',
        () => {
          const result = run('publish-release.ps1', '-ValidateOnly');
          assert.equal(result.status, 0, result.stderr);
          assert.match(result.stdout, /Validated release assets: v0\.3\.1/);
          assert.match(result.stdout, /Windows publisher signature is optional/);
        },
      );
      await t.test('a Windows executable with the wrong version is rejected', () => {
        const result = run('verify-windows-metadata.ps1', '-Paths', file, '-Version', '0.3.2');
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Unexpected Windows product version/);
      });
      await t.test(
        'modified release files are rejected even when unsigned publication is allowed',
        () => {
          writeFileSync(join(releaseDirectory, names[1]), 'modified after checksumming');
          const result = run('publish-release.ps1', '-ValidateOnly');
          assert.equal(result.status, 1);
          assert.match(result.stderr, /Checksum manifest mismatch/);
        },
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
