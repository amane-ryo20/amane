// 재생목록 이름 검색. (Lavalink 는 재생목록 검색을 못 해서 이것만 yt-dlp 로 처리해요)
import { ytdlpJson } from './ytdlp';

interface RawEntry {
  id?: string;
  url?: string;
}

interface RawResult {
  entries?: (RawEntry | null)[];
}

/** 이름으로 재생목록을 검색해서 첫 결과의 주소를 돌려줘요. (없으면 null) */
export async function searchPlaylistUrl(query: string): Promise<string | null> {
  // sp=EgIQAw== 는 유튜브 검색의 "재생목록만 보기" 필터예요.
  const raw = await ytdlpJson<RawResult>([
    '--flat-playlist',
    '--playlist-end',
    '1',
    '--',
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAw%3D%3D`,
  ]);
  const first = (raw.entries ?? [])[0];
  if (!first) return null;
  return first.url ?? (first.id ? `https://www.youtube.com/playlist?list=${first.id}` : null);
}
