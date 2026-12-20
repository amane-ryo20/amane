// /rtt: 봇이 의존하는 곳(디스코드, Lavalink, TTS, 인터넷)까지의 왕복 시간을 한 번에 재요.
import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { getShoukaku } from './music/lavalink';

const TIMEOUT_MS = 5000;
const NO_MENTION = { parse: [] as [] };

export const rttCommandData = [
  new SlashCommandBuilder()
    .setName('rtt')
    .setDescription('디스코드, Lavalink, TTS, 인터넷까지의 왕복 시간을 확인합니다.')
    .setContexts(InteractionContextType.Guild),
];

type Result = { ok: true; ms: number } | { ok: false; reason: string };

/** fn 이 끝날 때까지 걸린 시간(ms)을 재요. 실패하거나 시간이 넘으면 이유를 돌려줘요. */
async function measure(fn: (signal: AbortSignal) => Promise<unknown>): Promise<Result> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const start = performance.now();
  try {
    await fn(signal);
    return { ok: true, ms: Math.round(performance.now() - start) };
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: `${TIMEOUT_MS / 1000}초 초과` };
    return { ok: false, reason: err instanceof Error ? err.message : '알 수 없는 오류' };
  }
}

/** HTTP 응답이 오기만 하면 연결된 것으로 봐요. (상태 코드는 따지지 않아요) */
const httpRtt = (url: string) => measure((signal) => fetch(url, { method: 'HEAD', signal }));

async function lavalinkRtt(): Promise<Result> {
  let node;
  try {
    node = getShoukaku().getIdealNode();
  } catch {
    return { ok: false, reason: '초기화되지 않음' };
  }
  if (!node) return { ok: false, reason: '연결된 서버 없음' };
  const rest = node.rest;
  return measure(async () => {
    if (!(await rest.getLavalinkInfo())) throw new Error('응답 없음');
  });
}

/** 이벤트 루프가 얼마나 밀리는지 재요. (봇 서버가 바쁘면 커져요) */
function eventLoopLag(): Promise<number> {
  return new Promise((resolve) => {
    const start = performance.now();
    setImmediate(() => resolve(Math.round(performance.now() - start)));
  });
}

const fmt = (r: Result): string => (r.ok ? `${r.ms}ms` : `실패 (${r.reason})`);

export async function handleRtt(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();

  const [discordApi, lavalink, tts, internet, lag] = await Promise.all([
    httpRtt('https://discord.com/api/v10/gateway'),
    lavalinkRtt(),
    httpRtt('https://api.fish.audio'),
    httpRtt('https://www.cloudflare.com/cdn-cgi/trace'),
    eventLoopLag(),
  ]);

  const ws = interaction.client.ws.ping;
  const lines = [
    `<@${interaction.user.id}>선생님, 왕복 시간을 확인했습니다.`,
    `- 디스코드 게이트웨이(WebSocket): ${ws >= 0 ? `${ws}ms` : '아직 측정 중'}`,
    `- 디스코드 API: ${fmt(discordApi)}`,
    `- Lavalink(음악): ${fmt(lavalink)}`,
    `- Fish Audio(TTS): ${fmt(tts)}`,
    `- 인터넷(Cloudflare): ${fmt(internet)}`,
    `- 봇 서버 이벤트 루프 지연: ${lag}ms`,
  ];
  await interaction.editReply({ content: lines.join('\n'), allowedMentions: NO_MENTION });
}
