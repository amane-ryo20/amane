// yt-dlp 로 유튜브 정보를 JSON 으로 가져와요. (지금은 재생목록 이름 검색에만 써요)
// (youtube-dl-exec 가 npm install 때 yt-dlp 실행 파일을 내려받아 줘요)
import { spawn } from 'node:child_process';

/* eslint-disable @typescript-eslint/no-require-imports */
const { YOUTUBE_DL_PATH } = require('youtube-dl-exec/src/constants') as { YOUTUBE_DL_PATH: string };
/* eslint-enable @typescript-eslint/no-require-imports */

/** 이미 설치해 둔 yt-dlp 를 쓰고 싶으면 .env 에 YTDLP_PATH 를 적어 주세요. */
const ytdlpPath = (): string => process.env.YTDLP_PATH || YOUTUBE_DL_PATH;

/** 유튜브 해독에 쓸 자바스크립트 실행기. 기본은 node 이고, 비우면 옵션을 넣지 않아요. */
const jsRuntime = (): string => (process.env.YTDLP_JS_RUNTIME ?? 'node').trim();

const JSON_TIMEOUT_MS = 40_000;

/** 모든 yt-dlp 실행에 공통으로 넣는 옵션 */
const commonArgs = (): string[] => {
  const args = ['--quiet', '--no-warnings'];
  if (jsRuntime()) args.push('--js-runtimes', jsRuntime());
  return args;
};

const tail = (text: string) => text.trim().split('\n').slice(-3).join(' / ') || '오류 내용 없음';

/**
 * yt-dlp 로 영상/검색/재생목록 정보를 JSON 으로 가져와요.
 * 실패하면 yt-dlp 가 남긴 오류 내용을 담아 던져요.
 */
export function ytdlpJson<T = Record<string, unknown>>(args: string[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const child = spawn(ytdlpPath(), ['-J', ...commonArgs(), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-2000)));

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('정보를 가져오는 데 너무 오래 걸렸어요.'));
    }, JSON_TIMEOUT_MS);

    child.once('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? new Error(`yt-dlp 실행 파일을 찾을 수 없어요: ${ytdlpPath()}`) : e);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`yt-dlp 오류 (코드 ${code}): ${tail(err)}`));
      try {
        resolve(JSON.parse(out) as T);
      } catch {
        reject(new Error('yt-dlp 가 준 정보를 읽을 수 없어요.'));
      }
    });
  });
}
