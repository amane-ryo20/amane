// Lavalink 서버와의 연결. 노래 검색과 재생은 모두 Lavalink 가 처리해요.
import type { Client } from 'discord.js';
import { Connectors, LoadType, Shoukaku, type LavalinkResponse, type Track } from 'shoukaku';
import { config } from './config';

let shoukaku: Shoukaku | null = null;

/** 봇이 로그인하기 전에 한 번 불러 주세요. (로그인할 때 Lavalink 에 함께 접속해요) */
export function initLavalink(client: Client): Shoukaku {
  if (shoukaku) return shoukaku;

  shoukaku = new Shoukaku(
    new Connectors.DiscordJS(client),
    [
      {
        name: 'main',
        url: config.LAVALINK_HOST,
        auth: config.LAVALINK_PASSWORD,
        secure: config.LAVALINK_SECURE,
      },
    ],
    {
      reconnectTries: Infinity, // Lavalink 서버가 재시작돼도 계속 다시 접속해요
      reconnectInterval: 10,
      restTimeout: 30,
      moveOnDisconnect: false,
    },
  );

  shoukaku.on('ready', (name, resumed) => console.log(`[Lavalink] ${name} 연결됨${resumed ? ' (세션 복구)' : ''}`));
  shoukaku.on('error', (name, error) => console.error(`[Lavalink] ${name} 오류:`, error.message));
  shoukaku.on('close', (name, code, reason) => console.warn(`[Lavalink] ${name} 연결 끊김 (${code}) ${reason}`));
  shoukaku.on('reconnecting', (name, left) =>
    console.warn(`[Lavalink] ${name} 다시 연결하는 중... (남은 시도 ${Number.isFinite(left) ? left : '무제한'})`),
  );

  return shoukaku;
}

export function getShoukaku(): Shoukaku {
  if (!shoukaku) throw new Error('Lavalink 가 아직 초기화되지 않았어요.');
  return shoukaku;
}

/** Lavalink 에 링크나 검색어(ytsearch:...)를 넘겨 곡을 찾아요. */
export async function resolve(identifier: string): Promise<LavalinkResponse> {
  const node = getShoukaku().getIdealNode();
  if (!node) throw new Error('연결된 Lavalink 서버가 없어요.');

  const result = await node.rest.resolve(identifier);
  if (!result) throw new Error('Lavalink 가 응답하지 않았어요.');
  if (result.loadType === LoadType.ERROR) throw new Error(`Lavalink 오류: ${result.data.message}`);
  return result;
}

/** 유튜브에서 검색해서 곡 목록을 돌려줘요. (결과가 없으면 빈 배열) */
export async function searchTracks(query: string, limit = 1): Promise<Track[]> {
  const result = await resolve(`ytsearch:${query}`);
  if (result.loadType === LoadType.SEARCH) return result.data.slice(0, limit);
  if (result.loadType === LoadType.TRACK) return [result.data];
  return [];
}

export { LoadType, type Track };
