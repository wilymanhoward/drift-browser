import { strict as assert } from 'node:assert';
import {
  FuseV1Options,
  FuseVersion,
  getCurrentFuseWire,
} from '@electron/fuses';
import { FuseState } from '@electron/fuses/dist/constants.js';

// Check the executable itself, independently of electron-builder's settings.
export async function verifyFuses(exe) {
  const wire = await getCurrentFuseWire(exe);
  assert.equal(
    wire.version,
    FuseVersion.V1,
    'Unexpected Electron fuse version',
  );
  for (const [name, required] of Object.entries({
    RunAsNode: FuseState.DISABLE,
    EnableNodeOptionsEnvironmentVariable: FuseState.DISABLE,
    EnableNodeCliInspectArguments: FuseState.DISABLE,
    EnableCookieEncryption: FuseState.ENABLE,
    EnableEmbeddedAsarIntegrityValidation: FuseState.ENABLE,
    OnlyLoadAppFromAsar: FuseState.ENABLE,
  })) {
    assert.equal(
      wire[FuseV1Options[name]],
      required,
      `Unexpected fuse: ${name}`,
    );
  }
  console.log('Packaged Electron fuse checks passed');
}
