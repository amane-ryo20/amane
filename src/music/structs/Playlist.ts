import { config } from '../config';
import { LoadType, resolve } from '../lavalink';
import { searchPlaylistUrl } from '../youtube';
import { Song } from './Song';

const pattern = /^.*(youtu.be\/|list=)([^#&?]*).*/i;

export class Playlist {
  public title: string;
  public url: string;
  public videos: Song[];

  public constructor(title: string, url: string, videos: Song[]) {
    this.title = title;
    this.url = url;
    this.videos = videos;
  }

  /** 링크면 그 재생목록을, 아니면 이름으로 검색한 첫 재생목록을 불러와요. */
  public static async from(url: string = '', search: string = ''): Promise<Playlist> {
    let target = url;

    if (!pattern.test(url)) {
      // Lavalink 는 재생목록 이름 검색을 못 해서, 주소 찾기만 yt-dlp 로 해요.
      const found = await searchPlaylistUrl(search);
      if (!found) throw new Error(`No playlist found for ${search}`);
      target = found;
    }

    const result = await resolve(target);
    if (result.loadType !== LoadType.PLAYLIST) throw new Error(`Not a playlist: ${target}`);

    const videos = result.data.tracks.slice(0, config.MAX_PLAYLIST_SIZE).map((t) => Song.fromTrack(t));
    if (!videos.length) throw new Error(`Empty playlist: ${target}`);

    return new this(result.data.info.name || '재생목록', target, videos);
  }
}
