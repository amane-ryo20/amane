// 음악 기능이 함께 쓰는 공용 저장소. (서버별 대기열, 등록된 음악 명령어)
import { Collection, type Snowflake } from 'discord.js';
import type { MusicQueue } from './structs/MusicQueue';
import type { MusicCommand } from './types';

export const queues = new Collection<Snowflake, MusicQueue>();
export const musicCommands = new Collection<string, MusicCommand>();

// 명령어 이름 (한국어). 다른 파일에서 이름으로 명령어를 찾을 때 사용해요.
export const CMD = {
  play: '음악재생',
  playlist: '음악재생목록',
  search: '음악검색',
  queue: '음악대기열',
  nowplaying: '음악현재곡',
  skip: '음악건너뛰기',
  skipto: '음악점프',
  pause: '음악일시정지',
  resume: '음악다시재생',
  stop: '음악정지', // 슬래시 명령어로는 등록하지 않고 재생 메시지의 버튼에서만 써요.
  loop: '음악반복',
  shuffle: '음악섞기',
  volume: '음악볼륨',
  move: '음악순서변경',
  remove: '음악곡삭제',
  // 아래 두 개는 음악 전용이 아니라서 이름을 그대로 뒀어요.
  uptime: '가동시간',
  help: '도움말',
} as const;
