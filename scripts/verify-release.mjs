// Run before distributing Windows builds. Supply the expected certificate
// fingerprint from the signing authority, independently of the build output.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { load, JSON_SCHEMA } from 'js-yaml';
import { verifyFuses } from './verify-fuses.mjs';

const root = path.resolve(process.argv[2] ?? 'release');
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
const app = path.join(root, 'win-unpacked');
const exe = path.join(app, 'Drift.exe');
await verifyFuses(exe);
const fingerprint = process.env.DRIFT_SIGNER_SHA256;
if (!/^[a-f0-9]{64}$/i.test(fingerprint ?? ''))
  throw new Error(
    'Set DRIFT_SIGNER_SHA256 to the trusted signing certificate SHA-256 fingerprint.',
  );

const files = [
  exe,
  path.join(app, 'resources/app.asar.unpacked/dist/main/drift-bookmarks.exe'),
  path.join(app, 'resources/app.asar.unpacked/dist/main/drift-hello.exe'),
  path.join(app, 'resources/app.asar.unpacked/dist/main/drift-power.exe'),
  path.join(app, 'resources/app.asar.unpacked/dist/main/drift-move.node'),
  path.join(root, `Drift-Setup-${version}-x64.exe`),
];
const portable = path.join(root, `Drift-Portable-${version}-x64.exe`);
if (existsSync(portable)) files.push(portable);

// Keep paths out of the command string. Windows verifies the signature and
// its trust chain, then we match the signer against the release owner's pin.
const signer = execFileSync(
  path.join(
    process.env.SystemRoot,
    'System32/WindowsPowerShell/v1.0/powershell.exe',
  ),
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `
    $ErrorActionPreference = 'Stop'
    $env:PSModulePath = Join-Path $PSHOME Modules
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $sha = [Security.Cryptography.SHA256]::Create()
    foreach ($file in ($env:DRIFT_RELEASE_FILES | ConvertFrom-Json)) {
      $signature = Get-AuthenticodeSignature -LiteralPath $file
      if ($signature.Status -ne 'Valid') { throw "Invalid signature on $file ($($signature.Status))" }
      $cert = $signature.SignerCertificate
      $pin = [BitConverter]::ToString($sha.ComputeHash($cert.RawData)).Replace('-', '')
      if ($pin -ne $env:DRIFT_SIGNER_SHA256) { throw "Unexpected signer on $file" }
    }
    $cert.GetNameInfo('SimpleName', $false)
  `,
  ],
  {
    env: { ...process.env, DRIFT_RELEASE_FILES: JSON.stringify(files) },
    encoding: 'utf8',
    windowsHide: true,
  },
).trim();
const config = load(
  readFileSync(path.join(app, 'resources/app-update.yml'), 'utf8'),
  { schema: JSON_SCHEMA },
);
const publishers = [config?.publisherName].flat();
if (!signer || publishers.length !== 1 || publishers[0] !== signer)
  throw new Error('Set the update publisher to the verified release signer.');
console.log('Windows release signatures and update publisher verified');
