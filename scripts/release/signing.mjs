import { execFileSync } from 'node:child_process';
import { win32 } from 'node:path';

const toolResources = /\/Contents\/Resources\/(yt-dlp|ffmpeg|ffprobe|node)$/;

function windowsSigningConfig(environment, host) {
  if (host !== 'win32') throw new Error('Authenticode signing requires a Windows host');
  const tool = environment.CLIPKEEP_WIN_SIGNTOOL;
  const thumbprint = environment.CLIPKEEP_WIN_SIGN_THUMBPRINT;
  if (!tool || !win32.isAbsolute(tool) || win32.basename(tool).toLowerCase() !== 'signtool.exe'
    || !/^[\da-f]{40}$/i.test(thumbprint ?? '')) {
    throw new Error('Authenticode signing requires an absolute signtool.exe path and a certificate thumbprint');
  }
  return { tool, thumbprint };
}

export function verifyWindowsSignature(application, environment = process.env, host = process.platform) {
  if (environment.CLIPKEEP_RELEASE_MODE !== 'authenticode') return;
  const { tool } = windowsSigningConfig(environment, host);
  execFileSync(tool, ['verify', '/pa', application], { shell: false, windowsHide: true, stdio: 'inherit' });
}

export function signingOptions(environment, platform = 'darwin', host = process.platform) {
  const mode = environment.CLIPKEEP_RELEASE_MODE;
  if (platform === 'win32') {
    if (!mode || mode === 'local') return {};
    if (mode !== 'authenticode') throw new Error('Windows package signing uses authenticode mode');
    const { tool, thumbprint } = windowsSigningConfig(environment, host);
    return { windowsSign: { hookFunction: async file => {
      if (win32.basename(file) !== '拾片.exe') return;
      execFileSync(tool, ['sign', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com',
        '/td', 'SHA256', file], { shell: false, windowsHide: true, stdio: 'inherit' });
      verifyWindowsSignature(file, environment, host);
    } } };
  }
  if (mode && mode !== 'local' && mode !== 'developer-id') throw new Error('macOS package signing uses developer-id mode');
  const release = mode === 'developer-id';
  if (release && (!environment.CLIPKEEP_SIGN_IDENTITY?.startsWith('Developer ID Application:') || !environment.CLIPKEEP_NOTARY_PROFILE)) {
    throw new Error('Developer ID distribution requires an explicit Application identity and user-configured notary profile');
  }
  return {
    osxSign: {
      identity: release ? environment.CLIPKEEP_SIGN_IDENTITY : '-', identityValidation: release,
      preAutoEntitlements: false, preEmbedProvisioningProfile: false, strictVerify: true, continueOnError: false,
      ...(release ? {} : { ignore: [toolResources] }),
      optionsForFile: () => ({ hardenedRuntime: release, timestamp: release ? undefined : 'none', entitlements: 'assets/entitlements.plist' }),
    },
    ...(release ? { osxNotarize: { keychainProfile: environment.CLIPKEEP_NOTARY_PROFILE } } : {}),
  };
}
