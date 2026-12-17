// 접속 시간 추적: 선생님이 "온라인" 또는 "방해 금지" 상태였던 시간을 재서,
// 매일 00:00(한국 시간)에 지정된 채널에 전날 접속 시간을 올려요.
//
// · 자리 비움, 오프라인(오프라인 표시 포함), 봇은 세지 않아요.
// · 디스코드 개발자 포털 > Bot > Privileged Gateway Intents 에서 'PRESENCE INTENT' 를 켜야 해요.
// · 봇이 꺼져 있던 동안의 시간은 잴 수 없어요.
import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type PresenceStatus,
} from 'discord.js';
import { getDb } from './db';
import { grantPoints } from './leveling';
import { DAY } from './time';

const KST = 9 * 60 * 60 * 1000;
const FLUSH_INTERVAL_MS = 60_000;
const KEEP_DAYS = 31;
const MIN_REPORT_MS = 60_000; // 1분 미만은 순위에 넣지 않아요.
/** 전날 접속 시간 1위~10위에게 주는 포인트 (레벨 포인트) */
const RANK_REWARDS = [300, 250, 200, 150, 100, 80, 60, 40, 20, 10];

const noMention = { parse: [] as [] };

// ───────────────────────── 시간 계산 ─────────────────────────
/** 한국 날짜 'YYYY-MM-DD' */
export const kstDate = (ms: number): string => new Date(ms + KST).toISOString().slice(0, 10);

/** ms 이후에 오는 첫 한국 자정(00:00) 시각 */
export const nextKstMidnight = (ms: number): number => Math.floor((ms + KST) / DAY) * DAY + DAY - KST;

/** [from, to) 구간을 한국 날짜별로 나눠요. 자정을 넘긴 접속은 두 날에 나눠 기록돼요. */
export function splitByKstDay(from: number, to: number): { date: string; ms: number }[] {
  const parts: { date: string; ms: number }[] = [];
  let cur = from;
  while (cur < to) {
    const end = Math.min(to, nextKstMidnight(cur));
    parts.push({ date: kstDate(cur), ms: end - cur });
    cur = end;
  }
  return parts;
}

/** 3시간 12분 / 45분 / 1분 미만 */
export function formatDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h && m) return `${h}시간 ${m}분`;
  if (h) return `${h}시간`;
  if (m) return `${m}분`;
  return '1분 미만';
}

// ───────────────────────── DB ─────────────────────────
let tablesReady = false;
function db() {
  const d = getDb();
  if (!tablesReady) {
    d.exec(`
      -- 날짜별 접속 시간 (ms)
      CREATE TABLE IF NOT EXISTS online_time (
        guild_id TEXT NOT NULL,
        user_id  TEXT NOT NULL,
        date     TEXT NOT NULL,
        ms       INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, date)
      );
      -- 접속 시간을 올릴 채널
      CREATE TABLE IF NOT EXISTS online_report_channels (
        guild_id   TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL
      );
    `);
    tablesReady = true;
  }
  return d;
}

function addTime(guildId: string, userId: string, from: number, to: number): void {
  if (to <= from) return;
  const stmt = db().prepare(
    `INSERT INTO online_time (guild_id, user_id, date, ms) VALUES (?, ?, ?, ?)
     ON CONFLICT(guild_id, user_id, date) DO UPDATE SET ms = ms + excluded.ms`,
  );
  for (const part of splitByKstDay(from, to)) stmt.run(guildId, userId, part.date, part.ms);
}

function setReportChannel(guildId: string, channelId: string | null): void {
  if (channelId) {
    db()
      .prepare(
        `INSERT INTO online_report_channels (guild_id, channel_id) VALUES (?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .run(guildId, channelId);
  } else {
    db().prepare('DELETE FROM online_report_channels WHERE guild_id = ?').run(guildId);
  }
}

// ───────────────────────── 추적 ─────────────────────────
/** 지금 온라인/방해 금지인 선생님. 값은 마지막으로 DB 에 기록한 시각이에요. */
const sessions = new Map<string, { guildId: string; userId: string; since: number }>();
const key = (guildId: string, userId: string) => `${guildId}:${userId}`;

const isCounted = (status: PresenceStatus | undefined): boolean => status === 'online' || status === 'dnd';

function start(guildId: string, userId: string, now = Date.now()): void {
  const k = key(guildId, userId);
  if (!sessions.has(k)) sessions.set(k, { guildId, userId, since: now });
}

function end(guildId: string, userId: string, now = Date.now()): void {
  const k = key(guildId, userId);
  const s = sessions.get(k);
  if (!s) return;
  addTime(s.guildId, s.userId, s.since, now);
  sessions.delete(k);
}

/** 접속 중인 시간을 DB 에 기록해요. (봇이 갑자기 꺼져도 최대 1분만 잃어요) */
function flushAll(now = Date.now()): void {
  for (const s of sessions.values()) {
    addTime(s.guildId, s.userId, s.since, now);
    s.since = now;
  }
}

// ───────────────────────── 자정 보고 ─────────────────────────
async function sendReports(client: Client, date: string): Promise<void> {
  const channelIds = new Map(
    (
      db().prepare('SELECT guild_id, channel_id FROM online_report_channels').all() as unknown as {
        guild_id: string;
        channel_id: string;
      }[]
    ).map((r) => [r.guild_id, r.channel_id]),
  );
  // 보고 채널이 없는 서버도 순위 보상은 받아요.
  const recorded = (
    db().prepare('SELECT DISTINCT guild_id FROM online_time WHERE date = ?').all(date) as unknown as {
      guild_id: string;
    }[]
  ).map((r) => r.guild_id);

  for (const guildId of new Set([...channelIds.keys(), ...recorded])) {
    try {
      const channelId = channelIds.get(guildId);
      const fetched = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
      const channel = fetched?.isSendable() ? fetched : null;
      if (channelId && !channel) console.error(`[접속시간] ${guildId} 서버의 채널 ${channelId} 에 보낼 수 없어요.`);

      const list = db()
        .prepare('SELECT user_id, ms FROM online_time WHERE guild_id = ? AND date = ? AND ms >= ? ORDER BY ms DESC')
        .all(guildId, date, MIN_REPORT_MS) as unknown as { user_id: string; ms: number }[];

      // 1~10위에게 포인트를 줘요.
      const guild = client.guilds.cache.get(guildId);
      if (guild) {
        for (const [i, row] of list.slice(0, RANK_REWARDS.length).entries()) {
          await grantPoints(guild, row.user_id, RANK_REWARDS[i], channel).catch((err) =>
            console.error(`[접속시간] ${row.user_id} 순위 보상 실패:`, err instanceof Error ? err.message : err),
          );
        }
      }

      if (!channel) continue;

      const [, mm, dd] = date.split('-').map(Number);
      const title = `${mm}월 ${dd}일 접속 시간`;

      if (!list.length) {
        await channel.send({ content: `**${title}**\n어제 온라인 상태였던 선생님은 없습니다.` });
        continue;
      }

      const lines: string[] = [];
      let length = 0;
      for (const [i, row] of list.entries()) {
        const reward = guild && i < RANK_REWARDS.length ? ` · **+${RANK_REWARDS[i]}포인트**` : '';
        const line = `${i + 1}. <@${row.user_id}> · ${formatDuration(row.ms)}${reward}`;
        if (length + line.length + 30 > 4000) {
          lines.push(`... 외 ${list.length - i}명`);
          break;
        }
        lines.push(line);
        length += line.length + 1;
      }

      const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(lines.join('\n'))
        .setFooter({ text: '온라인 · 방해 금지 상태였던 시간 (자리 비움 제외) · 1~10위에게 포인트 지급' })
        .setColor('#5CC8FF');

      await channel.send({ embeds: [embed], allowedMentions: noMention });
    } catch (err) {
      console.error(`[접속시간] ${guildId} 서버 보고 실패:`, err instanceof Error ? err.message : err);
    }
  }

  // 오래된 기록은 지워요.
  db().prepare('DELETE FROM online_time WHERE date < ?').run(kstDate(Date.now() - KEEP_DAYS * DAY));
}

function scheduleMidnight(client: Client): void {
  const midnight = nextKstMidnight(Date.now());
  // 자정 1초 뒤에 실행해요. (타이머가 살짝 일찍 깨어나도 날짜가 확실히 넘어가 있도록)
  setTimeout(async () => {
    flushAll();
    await sendReports(client, kstDate(midnight - 1));
    scheduleMidnight(client);
  }, midnight - Date.now() + 1000);
}

// ───────────────────────── 명령어 ─────────────────────────
/** /접속시간채널 채널아이디:<ID 또는 '해제'> (관리자 전용) */
export async function setChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '관리자만 사용할 수 있는 명령어입니다, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const guildId = interaction.guildId!;
  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    setReportChannel(guildId, null);
    return interaction.reply({ content: '이제 접속 시간을 게시하지 않겠습니다. (기록은 계속됩니다)' });
  }

  const id = input.replace(/[<#>]/g, '');
  const channel = /^\d{15,25}$/.test(id) ? await interaction.guild!.channels.fetch(id).catch(() => null) : null;
  if (!channel || channel.type === ChannelType.GuildCategory || !channel.isSendable()) {
    return interaction.reply({
      content: '선생님, 이 서버에서 해당 ID의 채팅 채널을 찾지 못했습니다. 채널 우클릭 > ID 복사로 다시 입력해 주십시오.',
      flags: MessageFlags.Ephemeral,
    });
  }
  const me = interaction.guild!.members.me;
  if (me && !channel.permissionsFor(me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    return interaction.reply({
      content: `선생님, 아마네에게 <#${channel.id}> 에 메시지(임베드)를 보낼 권한이 없습니다. 권한을 먼저 확인해 주십시오.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  setReportChannel(guildId, channel.id);
  return interaction.reply({
    content: `매일 00:00 에 전날 접속 시간을 <#${channel.id}> 에 게시하겠습니다. (온라인 · 방해 금지 상태만 집계합니다)`,
  });
}

// ───────────────────────── 등록 ─────────────────────────
export function register(client: Client): void {
  client.on('presenceUpdate', (_old, presence) => {
    const guildId = presence.guild?.id;
    const user = presence.user;
    if (!guildId || !user || user.bot) return;

    if (isCounted(presence.status)) start(guildId, presence.userId);
    else end(guildId, presence.userId);
  });

  // 서버에서 나가면 그때까지만 세요.
  client.on('guildMemberRemove', (member) => end(member.guild.id, member.id));
  client.on('guildDelete', (guild) => {
    for (const s of [...sessions.values()]) if (s.guildId === guild.id) end(guild.id, s.userId);
  });

  client.once('clientReady', (c) => {
    // 봇이 켜졌을 때 이미 온라인인 선생님부터 세기 시작해요.
    const now = Date.now();
    for (const guild of c.guilds.cache.values()) {
      for (const presence of guild.presences.cache.values()) {
        if (presence.user?.bot) continue;
        if (isCounted(presence.status)) start(guild.id, presence.userId, now);
      }
    }
    console.log(`[접속시간] 지금 온라인인 선생님 ${sessions.size}명부터 세기 시작했어요.`);

    setInterval(() => flushAll(), FLUSH_INTERVAL_MS);
    scheduleMidnight(c);
  });

  // 봇을 끌 때 남은 시간을 기록해요. (DB 가 닫히기 전에 실행되도록 맨 앞에 넣어요)
  process.prependListener('exit', () => {
    try {
      flushAll();
    } catch {
      /* 무시 */
    }
  });
}
