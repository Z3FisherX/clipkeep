import { LOCAL_POSTPROCESSOR_ARGS } from '../downloads/local-input';
import { AppError } from '../errors';
import { run, type Runner } from '../process';
import { isYtdlpBinary } from '../process/platform';
import { blockedAddress } from './public-address';
import { startPublicProxy, type PublicProxy } from './public-proxy';
export type ProxyFactory = (url?: string) => Promise<PublicProxy>;
export function createNetworkRunner(runner: Runner = run, createProxy: ProxyFactory = () => startPublicProxy()): Runner {
  return async (binary, args, options = {}) => {
    const separator = args.lastIndexOf('--');
    const sourceRequest = options.platform !== undefined || options.network === 'public';
    if (!sourceRequest && (!isYtdlpBinary(binary) || separator < 0)) return runner(binary, args, options);
    if (options.signal?.aborted) throw new AppError('CANCELLED', '已取消读取。');
    if (separator !== args.length - 2 || separator < 0) throw new AppError('INPUT', '网页下载参数需要重新读取。');
    const proxy = await createProxy(args.at(-1));
    try {
      // Native VOD downloaders use yt-dlp's proxy. Any FFmpeg fallback is limited to local input.
      const guarded = [
        '--proxy', proxy.url, '--downloader', 'native', '--downloader-args', LOCAL_POSTPROCESSOR_ARGS,
        '--postprocessor-args', LOCAL_POSTPROCESSOR_ARGS,
      ];
      return await runner(binary, [...args.slice(0, separator), ...guarded, ...args.slice(separator)], options);
    } catch (error) {
      if (proxy.wasBlocked()) throw blockedAddress();
      throw error;
    } finally {
      await proxy.close();
    }
  };
}
