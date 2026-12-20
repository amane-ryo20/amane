// 레벨링: 채팅 1번 = 1포인트, 음성 채널에 1분 있을 때마다 1포인트.
// 레벨이 오르면 크레딧을 받아요. 포인트와 크레딧은 amane.db (SQLite) 에 서버별로 저장해요.
import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type Message,
  type SendableChannels,
} from 'discord.js';
import { getDb, getSettings, migrateJson, setSetting, transaction } from './db';
import { syncTierRole } from './levelRoles';

const VOICE_INTERVAL_MS = 60_000; // 1분
export const CURRENCY = '크레딧';

// ───────────────────────── 레벨 계산 ─────────────────────────
/**
 * 레벨 x-1 → x 로 올라가는 데 필요한 포인트: y = (2x² + 20x + 50) / 2 = x² + 10x + 25 = (x + 5)²
 *
 * 레벨이 오를수록 필요한 양이 "조금씩" 늘어나는 이차식이에요.
 * 지수식은 고레벨에서 한 레벨에 수만 포인트가 들어 상위권이 멈춰 버리지만,
 * 이차식은 상위권에서도 한 레벨 차이가 따라잡을 만한 거리로 유지돼요.
 *   1레벨 36 · 10레벨 225 · 20레벨 625 · 30레벨 1,225 · 50레벨 3,025 포인트
 */
export const needFor = (x: number): number => (x + 5) ** 2;

/** 누적 포인트로 현재 레벨과 다음 레벨까지의 진행도를 계산해요. */
export function levelInfo(points: number): { level: number; current: number; need: number } {
  let level = 0;
  let rest = points;
  while (rest >= needFor(level + 1)) {
    rest -= needFor(level + 1);
    level++;
  }
  return { level, current: rest, need: needFor(level + 1) };
}

/**
 * 레벨 L 에 도달했을 때 받는 크레딧.
 * 1레벨 10, 이후 10레벨 구간마다 늘어나는 양이 +10, +30, +50, +70 ... 으로 커져요.
 *   1~10레벨: 10, 20, ..., 100
 *  11~20레벨: 130, 160, ..., 400
 *  21~30레벨: 450, 500, ..., 900
 */
export function rewardFor(level: number): number {
  let reward = 0;
  for (let k = 1; k <= level; k++) reward += 10 + 20 * Math.floor((k - 1) / 10);
  return reward;
}

/** 레벨 from 초과 ~ to 이하의 보상 합계 */
const rewardBetween = (from: number, to: number): number => {
  let sum = 0;
  for (let l = from + 1; l <= to; l++) sum += rewardFor(l);
  return sum;
};

// ───────────────────────── DB ─────────────────────────
export interface Member {
  points: number;
  credits: number;
  rewarded_level: number;
  notify: number;
}

export function getMember(guildId: string, userId: string): Member {
  const row = getDb()
    .prepare('SELECT points, credits, rewarded_level, notify FROM members WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId) as unknown as Member | undefined;
  return row ?? { points: 0, credits: 0, rewarded_level: 0, notify: 1 };
}

export function putMember(guildId: string, userId: string, m: Member): void {
  getDb()
    .prepare(
      `INSERT INTO members (guild_id, user_id, points, credits, rewarded_level, notify) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         points = excluded.points, credits = excluded.credits,
         rewarded_level = excluded.rewarded_level, notify = excluded.notify`,
    )
    .run(guildId, userId, m.points, m.credits, m.rewarded_level, m.notify);
}

/**
 * 크레딧을 delta 만큼 더하거나 빼요. (게임 판돈, 상금 등)
 * 빼야 하는데 잔액이 모자라면 아무것도 바꾸지 않고 false 를 돌려줘요.
 */
export function addCredits(guildId: string, userId: string, delta: number): boolean {
  return transaction(() => {
    const m = getMember(guildId, userId);
    if (m.credits + delta < 0) return false;
    m.credits += delta;
    putMember(guildId, userId, m);
    return true;
  });
}

/** 서버 순위와 바로 위 사람까지 남은 포인트 */
function rankInfo(guildId: string, points: number): { rank: number; gap: number | null } {
  const db = getDb();
  const { above } = db
    .prepare('SELECT COUNT(*) AS above FROM members WHERE guild_id = ? AND points > ?')
    .get(guildId, points) as { above: number };
  const next = db
    .prepare('SELECT MIN(points) AS p FROM members WHERE guild_id = ? AND points > ?')
    .get(guildId, points) as { p: number | null };
  return { rank: above + 1, gap: next.p === null ? null : next.p - points };
}

/** 예전 levels.json 을 옮겨 오면서, 이미 도달한 레벨의 크레딧도 한꺼번에 지급해요. */
function migrate(): void {
  migrateJson<Record<string, Record<string, number>>>('levels.json', (data) => {
    for (const [guildId, users] of Object.entries(data)) {
      for (const [userId, points] of Object.entries(users)) {
        const level = levelInfo(points).level;
        putMember(guildId, userId, { points, credits: rewardBetween(0, level), rewarded_level: level, notify: 1 });
      }
    }
  });
}

interface LevelUp {
  level: number;
  reward: number;
  credits: number;
  notify: boolean;
}

/** 포인트를 amount 만큼 더하고, 레벨이 올랐으면 새 레벨과 받은 크레딧을 돌려줘요. */
function addPoint(guildId: string, userId: string, amount = 1): LevelUp | null {
  return transaction(() => {
    const m = getMember(guildId, userId);
    const oldLevel = levelInfo(m.points).level;
    m.points += amount;
    const newLevel = levelInfo(m.points).level;

    let reward = 0;
    // 처음 도달한 레벨에만 크레딧을 줘요. (초기화 후 다시 올라온 레벨은 보상 없음)
    if (newLevel > m.rewarded_level) {
      reward = rewardBetween(m.rewarded_level, newLevel);
      m.credits += reward;
      m.rewarded_level = newLevel;
    }
    putMember(guildId, userId, m);

    return newLevel > oldLevel ? { level: newLevel, reward, credits: m.credits, notify: m.notify === 1 } : null;
  });
}

/**
 * 레벨업 안내를 보내요.
 * - 본인이 /레벨알림 으로 껐으면 보내지 않아요. (크레딧은 그대로 받아요)
 * - /레벨채널 로 채널을 정해 두었으면 그 채널에만, 아니면 레벨이 오른 곳(채팅 채널/음성 채널 채팅)에 보내요.
 */
async function announce(guild: Guild, fallback: SendableChannels | null, userId: string, up: LevelUp): Promise<void> {
  if (!up.notify) return;

  let channel = fallback;
  const fixedId = getSettings(guild.id).level_channel_id;
  if (fixedId) {
    const fixed = await guild.channels.fetch(fixedId).catch(() => null);
    channel = fixed?.isSendable() ? fixed : null;
    if (!channel) console.error(`레벨업 안내 채널(${fixedId})에 보낼 수 없어요. /레벨채널 설정을 확인해 주세요.`);
  }
  if (!channel) return;

  const rewardText =
    up.reward > 0 ? ` 보상으로 **${up.reward} ${CURRENCY}** 을(를) 지급했습니다. (보유: ${up.credits} ${CURRENCY})` : '';
  await channel
    .send({
      content: `축하드립니다, <@${userId}>선생님. 레벨 **${up.level}** 에 도달하셨습니다.${rewardText}`,
      allowedMentions: { parse: [], users: [userId] },
    })
    .catch((err) => console.error('레벨업 안내 실패:', err instanceof Error ? err.message : err));
}

// ───────────────────────── 포인트 지급 ─────────────────────────
/** 다른 기능(예: 접속 시간 순위 보상)에서 포인트를 한꺼번에 줄 때 써요. 레벨이 오르면 안내도 보내요. */
export async function grantPoints(
  guild: Guild,
  userId: string,
  amount: number,
  fallback: SendableChannels | null,
): Promise<void> {
  const up = addPoint(guild.id, userId, amount);
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member) await syncTierRole(member, up?.level ?? levelInfo(getMember(guild.id, userId).points).level);
  if (up) await announce(guild, fallback, userId, up);
}

function onMessage(message: Message): void {
  if (!message.inGuild() || message.author.bot || message.system) return;

  try {
    const up = addPoint(message.guildId, message.author.id);
    if (message.member) void syncTierRole(message.member, up?.level ?? levelInfo(getMember(message.guildId, message.author.id).points).level);
    if (up) {
      void announce(message.guild, message.channel.isSendable() ? message.channel : null, message.author.id, up);
    }
  } catch (err) {
    console.error('채팅 포인트 지급 실패:', err);
  }
}

function voiceTick(client: Client): void {
  for (const guild of client.guilds.cache.values()) {
    for (const state of guild.voiceStates.cache.values()) {
      const channel = state.channel;
      if (!channel || !state.member || state.member.user.bot) continue;
      if (channel.id === guild.afkChannelId) continue; // 잠수 채널은 제외

      try {
        const up = addPoint(guild.id, state.id);
        void syncTierRole(state.member, up?.level ?? levelInfo(getMember(guild.id, state.id).points).level);
        // 안내 채널이 없으면 그 음성 채널의 채팅에 알려드려요.
        if (up) void announce(guild, channel.isSendable() ? channel : null, state.id, up);
      } catch (err) {
        console.error('음성 포인트 지급 실패:', err);
      }
    }
  }
}

// ───────────────────────── 명령어 ─────────────────────────
const isAdmin = (interaction: ChatInputCommandInteraction): boolean =>
  !!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

const adminOnly = (interaction: ChatInputCommandInteraction) =>
  interaction.reply({ content: '선생님, 이 명령어는 관리자만 사용할 수 있습니다.', flags: MessageFlags.Ephemeral });

export async function showLevel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const user = interaction.options.getUser('선생님') ?? interaction.user;
  const m = getMember(interaction.guildId!, user.id);
  const { level, current, need } = levelInfo(m.points);
  const { rank, gap } = rankInfo(interaction.guildId!, m.points);

  const filled = Math.min(10, Math.floor((current / need) * 10));
  const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);

  const embed = new EmbedBuilder()
    .setAuthor({ name: user.displayName, iconURL: user.displayAvatarURL() })
    .setDescription(
      [
        `**레벨 ${level}** · 서버 ${rank}위`,
        `${bar} ${current} / ${need}`,
        gap === null ? '현재 서버 1위입니다.' : `바로 위 선생님까지 **${gap}포인트** 남았습니다.`,
        `누적 포인트: **${m.points}**`,
        `보유 ${CURRENCY}: **${m.credits}**`,
        // 이미 보상을 받은 레벨이면 다시 주지 않으니, 실제로 받을 양을 보여 줘요.
        level + 1 > m.rewarded_level
          ? `다음 레벨 보상: ${rewardFor(level + 1)} ${CURRENCY}`
          : `다음 레벨 보상: 없음 (레벨 ${m.rewarded_level + 1}부터 다시 지급됩니다)`,
        `레벨업 알림: ${m.notify ? '켜짐' : '꺼짐'}`,
      ].join('\n'),
    )
    .setColor('#5BC0EB');

  return interaction.reply({ embeds: [embed] });
}

export async function showCredits(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const user = interaction.options.getUser('선생님') ?? interaction.user;
  const m = getMember(interaction.guildId!, user.id);
  return interaction.reply({
    content: `<@${user.id}>선생님의 ${CURRENCY}은(는) **${m.credits}** 입니다.`,
    allowedMentions: { parse: [] },
  });
}

/** /크레딧지급 한 번에 줄 수 있는 최대 크레딧 */
export const GIVE_MAX = 1_000_000;

/** /크레딧지급 — 관리자가 선생님에게 크레딧을 지급해요. */
export async function giveCredits(interaction: ChatInputCommandInteraction): Promise<unknown> {
  // 디스코드 쪽 권한 설정과 별개로 한 번 더 확인해요.
  if (!isAdmin(interaction)) return adminOnly(interaction);

  const guildId = interaction.guildId!;
  const user = interaction.options.getUser('선생님', true);
  const amount = interaction.options.getInteger('크레딧', true);
  const deny = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (user.bot) return deny('봇에게는 크레딧을 지급할 수 없습니다.');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > GIVE_MAX) {
    return deny(`한 번에 1 ~ ${GIVE_MAX.toLocaleString('ko-KR')} ${CURRENCY}까지 지급할 수 있습니다.`);
  }

  addCredits(guildId, user.id, amount);
  const balance = getMember(guildId, user.id).credits;
  console.log(`[크레딧지급] ${interaction.user.tag} → ${user.tag} +${amount} (잔액 ${balance})`);
  return interaction.reply({
    content: `<@${user.id}>선생님에게 **${amount.toLocaleString('ko-KR')} ${CURRENCY}**을(를) 지급했습니다. (보유: ${balance.toLocaleString('ko-KR')} ${CURRENCY})`,
    allowedMentions: { users: [user.id] },
  });
}

export async function showRanking(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const top = getDb()
    .prepare('SELECT user_id, points FROM members WHERE guild_id = ? AND points > 0 ORDER BY points DESC LIMIT 10')
    .all(interaction.guildId!) as unknown as { user_id: string; points: number }[];

  if (top.length === 0) {
    return interaction.reply({ content: '아직 포인트를 모은 선생님이 없습니다.' });
  }

  // 각 순위마다 바로 위 사람과의 차이를 보여 줘서 "따라잡을 수 있겠다" 싶게 해요.
  const lines = top.map((r, i) => {
    const gap = i === 0 ? '' : ` · 위와 ${top[i - 1].points - r.points}포인트 차이`;
    return `**${i + 1}.** <@${r.user_id}> · 레벨 ${levelInfo(r.points).level} (${r.points}포인트)${gap}`;
  });

  // 순위 밖이면 내 위치도 알려 줘요.
  const me = getMember(interaction.guildId!, interaction.user.id);
  const { rank, gap } = rankInfo(interaction.guildId!, me.points);
  if (rank > top.length && me.points > 0) {
    lines.push('', `선생님은 현재 **${rank}위** 입니다. 바로 위까지 ${gap}포인트 남았습니다.`);
  }

  const embed = new EmbedBuilder().setTitle('레벨 순위').setDescription(lines.join('\n')).setColor('#5BC0EB');
  return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

/** /레벨알림 켜기:true/false — 내 레벨업 안내를 켜고 꺼요. */
export async function setNotify(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const on = interaction.options.getBoolean('켜기', true);
  const m = getMember(interaction.guildId!, interaction.user.id);
  m.notify = on ? 1 : 0;
  putMember(interaction.guildId!, interaction.user.id, m);
  return interaction.reply({
    content: on
      ? '알겠습니다, 선생님. 레벨이 오르면 다시 알려드리겠습니다.'
      : '알겠습니다, 선생님. 이제 레벨이 올라도 알리지 않겠습니다. (크레딧은 그대로 지급됩니다)',
    flags: MessageFlags.Ephemeral,
  });
}

/** /레벨채널 채널아이디:<ID 또는 해제> — 레벨업 안내를 보낼 채널을 고정해요. (관리자) */
export async function setLevelChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!isAdmin(interaction)) return adminOnly(interaction);

  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    setSetting(interaction.guildId!, 'level_channel_id', null);
    return interaction.reply({ content: '레벨업 안내 채널 고정을 해제했습니다. 이제 레벨이 오른 곳에 알려드리겠습니다.' });
  }

  // 채널 ID 숫자만, 또는 <#123> 형태 모두 받아요.
  const id = input.replace(/[<#>]/g, '');
  const channel = /^\d{15,25}$/.test(id) ? await interaction.guild!.channels.fetch(id).catch(() => null) : null;

  if (!channel || channel.type === ChannelType.GuildCategory || !channel.isSendable()) {
    return interaction.reply({
      content: '선생님, 이 서버에서 해당 ID의 채팅 채널을 찾지 못했습니다. 채널 우클릭 > ID 복사로 다시 입력해 주십시오.',
      flags: MessageFlags.Ephemeral,
    });
  }
  const me = interaction.guild!.members.me;
  if (me && !channel.permissionsFor(me).has(PermissionFlagsBits.SendMessages)) {
    return interaction.reply({
      content: `선생님, 아마네에게 <#${channel.id}> 에 메시지를 보낼 권한이 없습니다. 권한을 먼저 확인해 주십시오.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  setSetting(interaction.guildId!, 'level_channel_id', channel.id);
  return interaction.reply({ content: `앞으로 레벨업 안내는 <#${channel.id}> 에만 보내겠습니다.` });
}

/**
 * 포인트(레벨)와 받은 보상 기록을 0으로 되돌려요.
 * 보상 기록도 지우기 때문에, 다시 레벨을 올리면 1레벨부터 크레딧을 새로 받아요.
 * 이미 가지고 있는 크레딧(잔액)은 그대로 둬요.
 */
export function resetPoints(guildId: string, userId: string): number {
  const before = getMember(guildId, userId).points;
  getDb()
    .prepare('UPDATE members SET points = 0, rewarded_level = 0 WHERE guild_id = ? AND user_id = ?')
    .run(guildId, userId);
  return before;
}

/**
 * /레벨초기화 유저 | 전체 — 관리자만 쓸 수 있어요.
 * 포인트(레벨)와 받은 보상 기록을 0으로 만들고, 크레딧 잔액은 그대로 둬요.
 */
export async function resetLevels(interaction: ChatInputCommandInteraction): Promise<unknown> {
  // 디스코드 쪽 권한 설정과 별개로 한 번 더 확인해요.
  if (!isAdmin(interaction)) return adminOnly(interaction);

  const guildId = interaction.guildId!;

  if (interaction.options.getSubcommand() === '유저') {
    const user = interaction.options.getUser('선생님', true);
    const before = resetPoints(guildId, user.id);
    const member = await interaction.guild!.members.fetch(user.id).catch(() => null);
    if (member) await syncTierRole(member, 0);
    return interaction.reply({
      content: `<@${user.id}>선생님의 레벨을 초기화했습니다. (레벨 ${levelInfo(before).level}, ${before}포인트 → 0)`,
      allowedMentions: { parse: [] },
    });
  }

  const { changes } = getDb()
    .prepare(
      'UPDATE members SET points = 0, rewarded_level = 0 WHERE guild_id = ? AND (points > 0 OR rewarded_level > 0)',
    )
    .run(guildId);
  void syncAllTierRoles(interaction.guild!);
  return interaction.reply({ content: `이 서버의 모든 선생님(${changes}명)의 레벨을 초기화했습니다.` });
}

/** 서버의 모든 멤버에게 레벨에 맞는 등급 역할을 맞춰 줘요. (봇이 켜질 때, 전체 초기화 후) */
async function syncAllTierRoles(guild: Guild): Promise<void> {
  try {
    const members = await guild.members.fetch();
    for (const member of members.values()) {
      if (member.user.bot) continue;
      await syncTierRole(member, levelInfo(getMember(guild.id, member.id).points).level);
    }
  } catch (err) {
    console.error(`[등급 역할] ${guild.name} 전체 맞추기 실패:`, err instanceof Error ? err.message : err);
  }
}

// ───────────────────────── 등록 ─────────────────────────
export function register(client: Client): void {
  migrate();
  client.on('messageCreate', onMessage);
  client.once('clientReady', () => {
    setInterval(() => voiceTick(client), VOICE_INTERVAL_MS);
    for (const guild of client.guilds.cache.values()) void syncAllTierRoles(guild);
  });
}
