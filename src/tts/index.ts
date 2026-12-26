// 사용자별 음성 모델로 채팅을 읽어 주는 TTS 기능 (Fish Audio)
// 음성 모델을 설정한 선생님이 음성 채널에 있을 때, 그 음성 채널의 채팅에 쓴 글을 읽어 줘요.
//
// 봇은 한 서버에서 음성 채널 하나에만 들어갈 수 있어서, 음악이 재생 중이면 TTS 는 쉬어요.
// (음악은 Lavalink 로, TTS 는 여기서 직접 재생해요)
import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type VoiceConnection,
} from '@discordjs/voice';
import {
  Events,
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type VoiceState,
} from 'discord.js';
import { spawn } from 'node:child_process';
import { fullCommandName } from '../commandName';
import { getDb } from '../db';
import { queues } from '../music/context';
import { getShoukaku } from '../music/lavalink';
import { formatSpeechText } from './formatSpeechText';

/* eslint-disable @typescript-eslint/no-require-imports */
const ffmpegStatic = require('ffmpeg-static') as string | null;
/* eslint-enable @typescript-eslint/no-require-imports */

const ffmpegPath = (): string => process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';
const fishApiKey = (): string | undefined => process.env.FISH_AUDIO_API_KEY?.trim() || undefined;

const CMD = {
  setModel: '음성모델 설정',
  getModel: '음성모델 확인',
  skip: 'tts 건너뛰기',
  leave: 'tts 종료', // 내 음성 모델 설정 지우기
} as const;

const MODEL_OPTION = '모델';

// ───────────────────────── 명령어 ─────────────────────────
/** "음성모델 설정" → "설정" */
const subName = (fullName: string): string => fullName.split(' ')[1];

export const ttsCommandData = [
  new SlashCommandBuilder()
    .setName('음성모델')
    .setDescription('내 채팅을 읽어 줄 음성 모델을 관리합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName(subName(CMD.setModel))
        .setDescription('내 채팅을 읽어 줄 Fish Audio 음성 모델을 설정합니다.')
        .addStringOption((o) =>
          o
            .setName(MODEL_OPTION)
            .setDescription('Fish Audio 음성 모델의 reference ID')
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(200),
        ),
    )
    .addSubcommand((s) => s.setName(subName(CMD.getModel)).setDescription('현재 설정된 내 음성 모델을 확인합니다.')),
  new SlashCommandBuilder()
    .setName('tts')
    .setDescription('채팅 읽기(TTS)를 제어합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName(subName(CMD.skip)).setDescription('현재 읽고 있는 TTS 를 건너뜁니다.'))
    .addSubcommand((s) =>
      s.setName(subName(CMD.leave)).setDescription('내 음성 모델 설정을 삭제하여 TTS 사용을 중지합니다.'),
    ),
].map((c) => c.toJSON());

// ───────────────────────── 음성 모델 저장 (amane.db) ─────────────────────────
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS tts_models (
        user_id TEXT PRIMARY KEY,
        model   TEXT NOT NULL
      );
    `);
    tableReady = true;
  }
  return d;
}

function getUserModel(userId: string): string | undefined {
  const row = db().prepare('SELECT model FROM tts_models WHERE user_id = ?').get(userId) as
    | { model: string }
    | undefined;
  return row?.model;
}

function setUserModel(userId: string, model: string): void {
  db()
    .prepare('INSERT INTO tts_models (user_id, model) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET model = excluded.model')
    .run(userId, model);
}

/** 음성 모델 설정을 지워요. 지울 게 있었으면 true */
function deleteUserModel(userId: string): boolean {
  return Number(db().prepare('DELETE FROM tts_models WHERE user_id = ?').run(userId).changes) > 0;
}

// ───────────────────────── Fish Audio ─────────────────────────
const modelTitles = new Map<string, string>();

async function getModelTitle(modelId: string): Promise<string> {
  const cached = modelTitles.get(modelId);
  if (cached) return cached;

  const response = await fetch(`https://api.fish.audio/model/${encodeURIComponent(modelId)}`, {
    headers: { Authorization: `Bearer ${fishApiKey()}` },
  });
  if (!response.ok) throw new Error(`Fish Audio 모델 조회 실패: ${response.status} ${await response.text()}`);

  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('title' in data) || typeof data.title !== 'string' || !data.title.trim()) {
    throw new Error('Fish Audio 모델 조회 응답에 모델 이름이 없어요.');
  }

  const title = data.title.trim();
  modelTitles.set(modelId, title);
  return title;
}

async function createSpeech(text: string, model: string): Promise<Buffer> {
  const response = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fishApiKey()}`,
      'Content-Type': 'application/json',
      model: 's2.1-pro-free',
    },
    body: JSON.stringify({ text, reference_id: model, format: 'mp3' }),
  });
  if (!response.ok) throw new Error(`Fish Audio 요청 실패: ${response.status} ${await response.text()}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * mp3 를 디스코드용 PCM(48kHz 스테레오 s16le)으로 바꿔요.
 * (음성 라이브러리 안의 FFmpeg 변환기는 최신 Node 에서 깨져서 ffmpeg 를 직접 실행해요)
 */
function mp3ToPcm(audio: Buffer) {
  const ffmpeg = spawn(
    ffmpegPath(),
    ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  );
  let err = '';
  ffmpeg.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-1000)));
  ffmpeg.on('error', (e) => console.error('[TTS] ffmpeg 실행 실패:', e.message));
  ffmpeg.on('close', (code) => {
    if (code) console.error(`[TTS] ffmpeg 종료 코드 ${code}: ${err.trim()}`);
  });
  ffmpeg.stdin.on('error', () => {});
  ffmpeg.stdin.end(audio);
  return ffmpeg;
}

// ───────────────────────── 음성 채널 ─────────────────────────
const players = new Map<string, AudioPlayer>();
const connections = new Map<string, VoiceConnection>();
const speakingQueues = new Map<string, Promise<void>>();
/** 연결을 끊을 때마다 1씩 올려서, 그 전에 줄 서 있던 TTS 는 읽지 않게 해요. */
const generations = new Map<string, number>();
const generationOf = (guildId: string): number => generations.get(guildId) ?? 0;

/** 이 서버에서 음악이 재생 중인지 (음악이 우선이에요) */
function isMusicActive(guildId: string): boolean {
  if (queues.has(guildId)) return true;
  try {
    return getShoukaku().connections.has(guildId);
  } catch {
    return false;
  }
}

/** TTS 음성 연결을 끊어요. 끊을 게 있었으면 true */
export function disconnect(guildId: string): boolean {
  const connection = connections.get(guildId);
  generations.set(guildId, generationOf(guildId) + 1);
  speakingQueues.delete(guildId);
  players.get(guildId)?.stop(true);
  if (!connection) return false;

  connections.delete(guildId);
  try {
    connection.destroy();
  } catch {
    /* 이미 정리된 연결이면 무시 */
  }
  return true;
}

async function getConnection(state: VoiceState): Promise<VoiceConnection> {
  const channel = state.channel;
  if (!channel) throw new Error('선생님이 음성 채널에 있지 않아요.');

  const existing = connections.get(channel.guild.id);
  if (existing && existing.joinConfig.channelId !== channel.id) disconnect(channel.guild.id);

  let connection = connections.get(channel.guild.id);
  if (!connection) {
    connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
    });
    connections.set(channel.guild.id, connection);
  }

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
  } catch (error) {
    disconnect(channel.guild.id);
    throw new Error(`음성 채널에 연결하지 못했어요: ${error instanceof Error ? error.message : error}`);
  }
  return connection;
}

function getPlayer(guildId: string): AudioPlayer {
  let player = players.get(guildId);
  if (!player) {
    player = createAudioPlayer();
    player.on('error', (error) => console.error(`[TTS] ${guildId} 재생 오류:`, error.message));
    players.set(guildId, player);
  }
  return player;
}

function skipCurrentSpeech(guildId: string): boolean {
  const player = players.get(guildId);
  if (!player || player.state.status === AudioPlayerStatus.Idle) return false;
  return player.stop(true);
}

function speak(state: VoiceState, text: () => Promise<string>, model: string): void {
  const guildId = state.guild.id;
  const generation = generationOf(guildId);
  // 기다리는 사이에 TTS 를 끝냈거나 음악이 시작됐으면 읽지 않아요.
  const cancelled = () => generationOf(guildId) !== generation || isMusicActive(guildId);

  const previous = speakingQueues.get(guildId) ?? Promise.resolve();
  const next = previous
    .then(async () => {
      if (cancelled()) return;

      const resolvedText = (await text()).trim();
      if (!resolvedText) return;

      const audio = await createSpeech(resolvedText, model);
      if (cancelled()) return;

      const player = getPlayer(guildId);
      (await getConnection(state)).subscribe(player);

      const ffmpeg = mp3ToPcm(audio);
      player.play(createAudioResource(ffmpeg.stdout, { inputType: StreamType.Raw }));

      await new Promise<void>((resolve) => {
        const finish = () => {
          player.off(AudioPlayerStatus.Idle, finish);
          if (ffmpeg.exitCode === null) ffmpeg.kill();
          resolve();
        };
        player.once(AudioPlayerStatus.Idle, finish);
      });
    })
    .catch((error) => console.error('[TTS] 음성 변환 또는 재생 실패:', error instanceof Error ? error.message : error));
  speakingQueues.set(guildId, next);
}

// ───────────────────────── 명령어 처리 ─────────────────────────
/** TTS 명령어면 처리하고 true, 아니면 false */
export async function handleCommand(interaction: ChatInputCommandInteraction): Promise<boolean> {
  const name = fullCommandName(interaction);
  if (!(Object.values(CMD) as string[]).includes(name)) return false;

  if ((name === CMD.setModel || name === CMD.getModel) && !fishApiKey()) {
    await interaction.reply('선생님, TTS 기능이 아직 설정되지 않았습니다. (.env 에 FISH_AUDIO_API_KEY 가 필요합니다)');
    return true;
  }

  if (name === CMD.setModel) {
    const model = interaction.options.getString(MODEL_OPTION, true).trim();
    await interaction.deferReply();
    try {
      const title = await getModelTitle(model);
      setUserModel(interaction.user.id, model);
      await interaction.editReply(`알겠습니다, 선생님. 이제 \`${title}\` 목소리로 읽어 드리겠습니다.`);
    } catch (error) {
      console.error('[TTS] 음성 모델 조회 또는 저장 실패:', error instanceof Error ? error.message : error);
      await interaction.editReply('음성 모델을 찾지 못했습니다. reference ID 를 확인하고 다시 시도해 주십시오, 선생님.');
    }
    return true;
  }

  if (name === CMD.getModel) {
    const model = getUserModel(interaction.user.id);
    if (!model) {
      await interaction.reply(`설정된 음성 모델이 없습니다, 선생님. \`/${CMD.setModel}\` 로 먼저 설정해 주십시오.`);
      return true;
    }
    await interaction.deferReply();
    try {
      const title = await getModelTitle(model);
      await interaction.editReply(`선생님의 현재 음성 모델은 \`${title}\` 입니다.`);
    } catch (error) {
      console.error('[TTS] 음성 모델 이름 조회 실패:', error instanceof Error ? error.message : error);
      await interaction.editReply('음성 모델 이름을 불러오지 못했습니다. 모델이 삭제되었거나 접근 권한이 없을 수 있습니다.');
    }
    return true;
  }

  if (name === CMD.leave) {
    if (!deleteUserModel(interaction.user.id)) {
      await interaction.reply('선생님은 등록된 음성 모델이 없습니다.');
      return true;
    }
    await interaction.reply(
      `음성 모델 설정을 삭제했습니다, 선생님. 이제 채팅을 읽지 않겠습니다. (다시 사용하려면 \`/${CMD.setModel}\`)`,
    );
    return true;
  }

  if (!interaction.guildId) {
    await interaction.reply('서버에서만 사용할 수 있는 명령어입니다.');
    return true;
  }

  // tts 건너뛰기
  const skipped = skipCurrentSpeech(interaction.guildId);
  await interaction.reply(skipped ? '읽던 TTS 를 건너뛰었습니다, 선생님.' : '현재 읽고 있는 TTS 가 없습니다, 선생님.');
  return true;
}

// ───────────────────────── 이벤트 등록 ─────────────────────────
export function register(client: Client): void {
  if (!fishApiKey()) {
    console.warn('[TTS] .env 에 FISH_AUDIO_API_KEY 가 없어서 채팅 읽기는 꺼져 있어요.');
  }

  client.on(Events.MessageCreate, (message) => {
    if (!fishApiKey()) return;
    const content = message.content.trim();
    if (message.author.bot || !message.guild || !content || message.flags.has('SuppressNotifications')) return;

    // 그 선생님이 들어가 있는 음성 채널의 채팅에 쓴 글만 읽어요.
    const state = message.guild.voiceStates.cache.get(message.author.id);
    if (!state?.channelId || state.channelId !== message.channelId) return;

    if (isMusicActive(message.guild.id)) return;

    const model = getUserModel(message.author.id);
    if (!model) return;

    speak(state, () => formatSpeechText(message, content), model);
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guildId = newState.guild.id;
    if (!connections.has(guildId)) return;

    // 봇이 음성 채널에서 나가졌으면 정리해요.
    if (oldState.member?.id === client.user?.id && oldState.channelId && !newState.channelId) {
      disconnect(guildId);
      return;
    }

    // 음성 채널에 봇만 남으면 나가요.
    const botState = newState.guild.voiceStates.cache.get(client.user?.id ?? '');
    if (botState?.channelId) {
      const channel = newState.guild.channels.cache.get(botState.channelId);
      if (channel?.isVoiceBased() && channel.members.every((member) => member.user.bot)) disconnect(guildId);
    }
  });
}
