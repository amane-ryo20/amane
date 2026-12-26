// 오늘의 성경 구절 (/성경, /성경채널)
// - 하루에 한 구절씩, 한국 시간 00시에 무작위로 바뀌어요. 같은 날에는 누가 써도, 봇을 다시 켜도 같은 구절이에요.
// - /성경채널 로 정한 채널에는 매일 00시에 알아서 올려요.
// - 모든 구절이 한 번씩 나오기 전에는 같은 구절이 다시 나오지 않아요.
// 구절 목록은 data/bible.txt 에 있어요. (한 줄에 "책 장:절|본문")
import fs from 'node:fs';
import path from 'node:path';
import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
} from 'discord.js';
import { getDb } from './db';
import { kstDate, nextKstMidnight } from './online';
import { DAY, KST } from './time';

const BIBLE_FILE = path.join(__dirname, '..', 'data', 'bible.txt');
// 저작재산권은 만료됐지만 출처는 꼭 표시해야 해요.
const SOURCE = '성경전서 개역한글판 · 대한성서공회';

export interface Verse {
  ref: string;
  text: string;
}

let cache: Verse[] | null = null;

/** data/bible.txt 를 처음 쓸 때 한 번만 읽어요. */
export function loadVerses(): Verse[] {
  if (cache) return cache;
  cache = fs
    .readFileSync(BIBLE_FILE, 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#') && line.includes('|'))
    .map((line) => {
      const [ref, text] = line.split('|');
      return { ref: ref.trim(), text: text.trim() };
    });
  return cache;
}

/** 시드가 같으면 항상 같은 순서로 난수를 만들어요. (mulberry32) */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 그날의 구절. 구절 수만큼의 날을 한 바퀴로 보고, 바퀴마다 순서를 새로 섞어요. */
export function verseOfDay(verses: Verse[], now: number = Date.now()): Verse {
  const day = Math.floor((now + KST) / DAY);
  const random = seededRandom(Math.floor(day / verses.length));
  const order = verses.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return verses[order[day % verses.length]];
}

function buildEmbed(now: number): EmbedBuilder {
  const verse = verseOfDay(loadVerses(), now);
  const date = new Date(now).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long' });
  return new EmbedBuilder()
    .setTitle('오늘의 성경 구절')
    .setDescription(`${verse.text}\n\n**${verse.ref}**`)
    .setFooter({ text: `${date} · ${SOURCE}` })
    .setColor('#C9A227');
}

/** /성경 */
export function show(interaction: ChatInputCommandInteraction): Promise<unknown> {
  return interaction.reply({ embeds: [buildEmbed(Date.now())] });
}

// ───────────────────────── 매일 게시할 채널 ─────────────────────────
// 접속 시간을 올리는 채널(/접속시간 채널)과는 따로 저장해요.
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS bible_channels (
        guild_id   TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        last_date  TEXT NOT NULL  -- 마지막으로 게시한 한국 날짜 (YYYY-MM-DD). 같은 날 두 번 올리지 않게 해요.
      );
    `);
    tableReady = true;
  }
  return d;
}

/** 오늘 구절을 아직 올리지 않은 채널에 올려요. */
export async function postDue(client: Client, now: number = Date.now()): Promise<void> {
  const today = kstDate(now);
  const targets = db()
    .prepare('SELECT guild_id, channel_id FROM bible_channels WHERE last_date < ?')
    .all(today) as unknown as { guild_id: string; channel_id: string }[];

  for (const { guild_id: guildId, channel_id: channelId } of targets) {
    try {
      // 먼저 기록한 뒤 보내요. (보내는 도중 봇이 꺼져도 두 번 올라가지 않아요)
      db().prepare('UPDATE bible_channels SET last_date = ? WHERE guild_id = ?').run(today, guildId);
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isSendable()) {
        console.error(`[성경] ${guildId} 서버의 채널 ${channelId} 에 보낼 수 없어요.`);
        continue;
      }
      await channel.send({ embeds: [buildEmbed(now)] });
    } catch (err) {
      console.error(`[성경] ${guildId} 서버 게시 실패:`, err instanceof Error ? err.message : err);
    }
  }
}

/** /성경채널 채널아이디:<ID 또는 '해제'> (관리자 전용) */
export async function setChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '관리자만 사용할 수 있는 명령어입니다, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const guildId = interaction.guildId!;
  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    db().prepare('DELETE FROM bible_channels WHERE guild_id = ?').run(guildId);
    return interaction.reply({ content: '이제 성경 구절을 매일 게시하지 않겠습니다. (`/성경` 은 계속 사용할 수 있습니다)' });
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

  // 오늘은 이미 올린 것으로 적어 두고, 다음 00시부터 올려요. (채널을 바꿔도 하루에 두 번 올라가지 않아요)
  db()
    .prepare(
      `INSERT INTO bible_channels (guild_id, channel_id, last_date) VALUES (?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id, last_date = excluded.last_date`,
    )
    .run(guildId, channel.id, kstDate(Date.now()));
  return interaction.reply({ content: `매일 00:00 에 오늘의 성경 구절을 <#${channel.id}> 에 게시하겠습니다.` });
}

function scheduleMidnight(client: Client): void {
  // 자정 1초 뒤에 실행해요. (타이머가 살짝 일찍 깨어나도 날짜가 확실히 넘어가 있도록)
  const delay = nextKstMidnight(Date.now()) - Date.now() + 1000;
  setTimeout(() => {
    scheduleMidnight(client);
    postDue(client).catch((err) => console.error('[성경] 게시 실패:', err));
  }, delay);
}

export function register(client: Client): void {
  client.once('clientReady', async (c) => {
    scheduleMidnight(c);
    await postDue(c); // 00시에 봇이 꺼져 있었다면 켜질 때 올려요.
  });
}
