import 'dotenv/config';

const toInt = (value: string | undefined, fallback: number): number => {
  const n = parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};

// .env 에서 바꿀 수 있는 음악 기능 설정 (없으면 기본값 사용)
export const config = {
  /** 재생목록에서 한 번에 불러올 최대 곡 수 */
  MAX_PLAYLIST_SIZE: toInt(process.env.MAX_PLAYLIST_SIZE, 10),
  /** true 면 봇이 보낸 안내 메시지를 곡이 끝난 뒤 지웁니다 */
  PRUNING: process.env.PRUNING === 'true',
  /** 대기열이 끝난 뒤 음성 채널에 머무는 시간(초) */
  STAY_TIME: toInt(process.env.STAY_TIME, 30),
  /** 기본 볼륨 (0 ~ 100) */
  DEFAULT_VOLUME: toInt(process.env.DEFAULT_VOLUME, 100),

  /** Lavalink 호스트:포트 (http:// 없이) */
  LAVALINK_HOST: process.env.LAVALINK_HOST || 'localhost:2333',
  /** Lavalink 비밀번호 */
  LAVALINK_PASSWORD: process.env.LAVALINK_PASSWORD || 'youshallnotpass',
  /** https/wss 로 접속할지 */
  LAVALINK_SECURE: process.env.LAVALINK_SECURE === 'true',
};
