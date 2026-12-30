import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

export function executableName(name: string, platform = process.platform) {
  return platform === 'win32' ? name + '.exe' : name;
}

export function isYtdlpBinary(path: string) {
  return /^yt-dlp(?:\.exe)?$/i.test(win32.basename(path));
}

export function posixToolDirectories(platform = process.platform, architecture = process.arch) {
  const standard = ['/usr/local/bin', posix.join(homedir(), '.local/bin'), '/usr/bin', '/bin'];
  return platform === 'darwin' && architecture === 'arm64' ? [posix.join('/opt', 'homebrew', 'bin'), ...standard] : standard;
}

export function windowsSystemRoot(environment: NodeJS.ProcessEnv) {
  // Use an absolute local OS path for taskkill and the process search path.
  const root = environment.SystemRoot;
  return root && /^[a-z]:\\[^;\r\n"]+$/i.test(root) ? root : 'C:\\Windows';
}

export function processEnvironment(platform = process.platform, environment = process.env): NodeJS.ProcessEnv {
  if (platform !== 'win32') {
    return {
      PATH: posixToolDirectories(platform).filter(dir => !dir.endsWith('/.local/bin')).join(':'),
      HOME: environment.HOME,
      TMPDIR: environment.TMPDIR,
      LANG: 'en_US.UTF-8',
    };
  }

  const systemRoot = windowsSystemRoot(environment);
  return {
    SystemRoot: systemRoot,
    COMSPEC: win32.join(systemRoot, 'System32', 'cmd.exe'),
    USERPROFILE: environment.USERPROFILE,
    LOCALAPPDATA: environment.LOCALAPPDATA,
    TEMP: environment.TEMP,
    TMP: environment.TMP,
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    PATH: [win32.join(systemRoot, 'System32'), systemRoot].join(';'),
  };
}

export function windowsTaskkill(pid: number, force: boolean, environment = process.env) {
  return {
    executable: win32.join(windowsSystemRoot(environment), 'System32', 'taskkill.exe'),
    args: ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])],
  };
}
