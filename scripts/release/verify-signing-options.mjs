import assert from 'node:assert/strict';
import { signingOptions } from './signing.mjs';
import { archiveNames, releaseTarget } from './targets.mjs';
const local = signingOptions({});
assert.equal(local.osxSign.identity, '-');
assert.equal(local.osxSign.optionsForFile().hardenedRuntime, false);
assert.equal(local.osxNotarize, undefined);
assert.throws(() => signingOptions({ CLIPKEEP_RELEASE_MODE: 'developer-id' }));
const release = signingOptions({ CLIPKEEP_RELEASE_MODE: 'developer-id', CLIPKEEP_SIGN_IDENTITY: 'Developer ID Application: Fixture', CLIPKEEP_NOTARY_PROFILE: 'fixture-profile' });
assert.equal(release.osxSign.optionsForFile().hardenedRuntime, true);
assert.equal(release.osxNotarize.keychainProfile, 'fixture-profile');
assert.equal(release.osxSign.ignore, undefined);
console.log('PASS local and Developer ID signing configurations; release requires explicit identity and notary profile');

for (const name of ['yt-dlp', 'ffmpeg', 'ffprobe', 'node']) {
  assert.equal(local.osxSign.ignore[0].test('/fixture/Contents/Resources/' + name), true);
}
assert.deepEqual(signingOptions({}, 'win32', 'darwin'), {});
assert.throws(() => signingOptions({ CLIPKEEP_RELEASE_MODE: 'authenticode' }, 'win32', 'darwin'), /Windows host/);
assert.throws(() => signingOptions({ CLIPKEEP_RELEASE_MODE: 'authenticode' }, 'win32', 'win32'), /thumbprint/);
const windows = signingOptions({
  CLIPKEEP_RELEASE_MODE: 'authenticode', CLIPKEEP_WIN_SIGNTOOL: 'C:\\Tools\\signtool.exe',
  CLIPKEEP_WIN_SIGN_THUMBPRINT: '0'.repeat(40),
}, 'win32', 'win32');
assert.equal(typeof windows.windowsSign.hookFunction, 'function');
assert.deepEqual(releaseTarget(['--platform', 'win32', '--arch', 'x64'], {}, 'darwin'), {
  platform: 'win32', arch: 'x64', suffix: 'win-x64', folder: '拾片-win32-x64', entry: '拾片.exe',
});
assert.equal(releaseTarget([], { CLIPKEEP_PLATFORM: 'darwin', CLIPKEEP_ARCH: 'arm64' }, 'darwin').suffix, 'mac-arm64');
assert.throws(() => releaseTarget(['--arch', 'arm64'], {}, 'win32'), /Supported package targets/);
assert.deepEqual(archiveNames('1.0.0'), ['Clipkeep-1.0.0-mac-arm64.zip', 'Clipkeep-1.0.0-win-x64.zip']);
console.log('PASS Windows Authenticode opt-in, cross-platform release targets and archive names');
