import { i18n } from '../i18n';
import { LoadType, resolve, searchTracks, type Track } from '../lavalink';
import { isURL } from '../utils';

export interface SongData {
  url: string;
  title: string;
  /** 초 단위. 실시간 방송이면 0 */
  duration: number;
  /** Lavalink 가 재생할 때 쓰는 곡 데이터 */
  encoded: string;
}

export class Song {
  public readonly url: string;
  public readonly title: string;
  public readonly duration: number;
  public readonly encoded: string;

  public constructor({ url, title, duration, encoded }: SongData) {
    this.url = url;
    this.title = title;
    this.duration = duration;
    this.encoded = encoded;
  }

  /** Lavalink 가 돌려준 곡 정보로 만들어요. */
  public static fromTrack(track: Track): Song {
    return new this({
      url: track.info.uri ?? `https://www.youtube.com/watch?v=${track.info.identifier}`,
      title: track.info.title || '제목 없음',
      duration: track.info.isStream ? 0 : Math.floor(track.info.length / 1000),
      encoded: track.encoded,
    });
  }

  /** 링크면 그 곡을, 아니면 검색어로 찾은 첫 곡을 만들어요. */
  public static async from(url: string = '', search: string = ''): Promise<Song> {
    if (isURL.test(url)) {
      const result = await resolve(url);

      if (result.loadType === LoadType.TRACK) return this.fromTrack(result.data);
      if (result.loadType === LoadType.SEARCH && result.data[0]) return this.fromTrack(result.data[0]);
      if (result.loadType === LoadType.PLAYLIST && result.data.tracks.length) {
        const selected = result.data.tracks[result.data.info.selectedTrack] ?? result.data.tracks[0];
        return this.fromTrack(selected);
      }

      // Lavalink 가 읽을 수 없는 링크예요.
      const err = new Error(`Unsupported URL: ${url}`);
      err.name = 'InvalidURL';
      throw err;
    }

    const [result] = await searchTracks(search, 1);

    if (!result) {
      console.log(`No results found for ${search}`);
      const err = new Error(`No search results found for ${search}`);
      err.name = 'NoResults';
      throw err;
    }

    return this.fromTrack(result);
  }

  public startMessage(): string {
    return i18n.__mf('play.startedPlaying', { title: this.title, url: this.url });
  }
}
