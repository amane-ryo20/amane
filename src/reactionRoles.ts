// 반응 역할: 정해 둔 메시지에 이모지 반응을 누르면 역할을 주고, (토글이면) 반응을 취소하면 역할을 회수해요.
//   /역할지급 메세지 메시지  → 역할을 줄 메시지를 정해요. (이후 /역할지급 이모지, /역할지급 설정 은 이 메시지에 적용)
//   /역할지급 이모지 이모지 [역할] → 이모지와 역할을 연결해요. 역할을 비우면 그 이모지 연결을 지워요.
//   /역할지급 설정 [토글] [하나만] → 반응을 취소하면 역할도 회수할지, 한 메시지에서 역할을 하나만 고르게 할지
import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type Message,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from 'discord.js';
import { getDb } from './db';

// ───────────────────────── DB ─────────────────────────
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      -- 반응 역할을 쓰는 메시지와 그 설정
      CREATE TABLE IF NOT EXISTS reaction_role_messages (
        message_id  TEXT PRIMARY KEY,
        guild_id    TEXT NOT NULL,
        channel_id  TEXT NOT NULL,
        toggle      INTEGER NOT NULL DEFAULT 1, -- 1: 반응을 취소하면 역할도 회수 / 0: 한 번 받으면 유지
        unique_role INTEGER NOT NULL DEFAULT 0  -- 1: 이 메시지에서는 역할을 하나만 가질 수 있음
      );
      -- 메시지별 이모지 → 역할
      CREATE TABLE IF NOT EXISTS reaction_roles (
        message_id TEXT NOT NULL,
        emoji_key  TEXT NOT NULL, -- 서버 이모지는 ID, 기본 이모지는 그 문자
        emoji      TEXT NOT NULL, -- 화면에 보여 줄 형태 (<:이름:ID> 또는 문자)
        role_id    TEXT NOT NULL,
        PRIMARY KEY (message_id, emoji_key)
      );
      -- 서버별로 지금 설정 중인 메시지 (/역할지급 메세지 로 정한 것)
      CREATE TABLE IF NOT EXISTS reaction_role_current (
        guild_id   TEXT PRIMARY KEY,
        message_id TEXT NOT NULL
      );
    `);
    tableReady = true;
  }
  return d;
}

interface RRMessage {
  message_id: string;
  guild_id: string;
  channel_id: string;
  toggle: number;
  unique_role: number;
}
interface RRPair {
  emoji_key: string;
  emoji: string;
  role_id: string;
}

const getMessage = (messageId: string) =>
  db().prepare('SELECT * FROM reaction_role_messages WHERE message_id = ?').get(messageId) as unknown as
    | RRMessage
    | undefined;

const getPairs = (messageId: string) =>
  db()
    .prepare('SELECT emoji_key, emoji, role_id FROM reaction_roles WHERE message_id = ? ORDER BY rowid')
    .all(messageId) as unknown as RRPair[];

function getCurrent(guildId: string): RRMessage | undefined {
  const row = db().prepare('SELECT message_id FROM reaction_role_current WHERE guild_id = ?').get(guildId) as
    | { message_id: string }
    | undefined;
  return row ? getMessage(row.message_id) : undefined;
}

function removeMessage(messageId: string): void {
  const d = db();
  d.prepare('DELETE FROM reaction_roles WHERE message_id = ?').run(messageId);
  d.prepare('DELETE FROM reaction_role_messages WHERE message_id = ?').run(messageId);
  d.prepare('DELETE FROM reaction_role_current WHERE message_id = ?').run(messageId);
}

// ───────────────────────── 이모지 ─────────────────────────
/** 디스코드는 기본 이모지 뒤의 모양 선택 문자(FE0F)를 빼고 보내기도 해서, 비교할 때는 빼고 비교해요. */
const normalize = (s: string) => s.replace(/️/g, '');

/** 반응에서 저장용 키를 뽑아요. */
const reactionKey = (r: MessageReaction | PartialMessageReaction) =>
  r.emoji.id ?? normalize(r.emoji.name ?? '');

/** 입력한 이모지를 해석해요. 서버 이모지(<:이름:ID>)면 ID 를, 아니면 그 문자를 키로 써요. */
function parseEmoji(input: string): { key: string; react: string; display: string } | null {
  const custom = input.match(/^<(a?):(\w{1,32}):(\d{15,25})>$/);
  if (custom) return { key: custom[3], react: custom[3], display: input };
  if (/^\d{15,25}$/.test(input)) return { key: input, react: input, display: `<:_:${input}>` };
  // 기본 이모지: 공백 없는 짧은 이모지 문자열 (진짜 쓸 수 있는지는 반응을 달아 보며 확인해요)
  if (input.length <= 16 && !/\s/.test(input) && /\p{Extended_Pictographic}|⃣|[\u{1F1E6}-\u{1F1FF}]/u.test(input)) {
    return { key: normalize(input), react: input, display: input };
  }
  return null;
}

// ───────────────────────── 공용 ─────────────────────────
const noMention = { parse: [] as [] };

function ephemeral(interaction: ChatInputCommandInteraction, content: string) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: noMention });
}

function canManage(interaction: ChatInputCommandInteraction): boolean {
  return !!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles);
}

const linkOf = (m: RRMessage) => `https://discord.com/channels/${m.guild_id}/${m.channel_id}/${m.message_id}`;

/** 메시지 ID 또는 메시지 링크로 메시지를 찾아요. 채널을 모르면 지금 채널에서 찾아요. */
async function findMessage(interaction: ChatInputCommandInteraction, input: string): Promise<Message | null> {
  const guild = interaction.guild!;
  const link = input.match(/channels\/(\d+)\/(\d+)\/(\d+)/);
  const channelId = link ? link[2] : (interaction.options.getChannel('채널')?.id ?? interaction.channelId);
  const messageId = link ? link[3] : input;
  if (link && link[1] !== guild.id) return null;
  if (!/^\d{15,25}$/.test(messageId)) return null;

  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return null;
  return channel.messages.fetch(messageId).catch(() => null);
}

function summaryEmbed(m: RRMessage): EmbedBuilder {
  const pairs = getPairs(m.message_id);
  return new EmbedBuilder()
    .setTitle('역할 지급 설정')
    .setColor('#F8AA2A')
    .setDescription(
      [
        `메시지: ${linkOf(m)}`,
        `토글: **${m.toggle ? '켜짐' : '꺼짐'}** (${m.toggle ? '반응을 취소하면 역할도 회수합니다' : '반응을 취소해도 역할은 유지됩니다'})`,
        `하나만 선택: **${m.unique_role ? '켜짐' : '꺼짐'}**${m.unique_role ? ' (다른 이모지를 누르면 이전 역할을 회수합니다)' : ''}`,
        '',
        pairs.length ? pairs.map((p) => `${p.emoji} → <@&${p.role_id}>`).join('\n') : '연결된 이모지가 없습니다. /역할지급 이모지 로 추가해 주십시오.',
      ].join('\n'),
    );
}

// ───────────────────────── /역할지급 메세지 ─────────────────────────
export async function setMessage(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!canManage(interaction)) return ephemeral(interaction, '역할 관리 권한이 있는 선생님만 사용할 수 있습니다.');

  const guildId = interaction.guildId!;
  const input = interaction.options.getString('메시지', true).trim();

  if (input === '해제') {
    const current = getCurrent(guildId);
    if (!current) return ephemeral(interaction, '선생님, 설정 중인 역할 지급 메시지가 없습니다.');
    // 아마네가 달아 둔 반응도 치워요.
    const channel = await interaction.guild!.channels.fetch(current.channel_id).catch(() => null);
    const message = channel?.isTextBased() ? await channel.messages.fetch(current.message_id).catch(() => null) : null;
    if (message) {
      for (const p of getPairs(current.message_id)) {
        await message.reactions.cache
          .find((r) => reactionKey(r) === p.emoji_key)
          ?.users.remove(interaction.client.user.id)
          .catch(() => {});
      }
    }
    removeMessage(current.message_id);
    return interaction.reply({ content: `역할 지급을 해제했습니다, 선생님. (${linkOf(current)})`, allowedMentions: noMention });
  }

  const message = await findMessage(interaction, input);
  if (!message) {
    return ephemeral(
      interaction,
      '선생님, 메시지를 찾지 못했습니다. 메시지 우클릭 > ID 복사(또는 메시지 링크 복사)로 입력해 주십시오. ' +
        '다른 채널의 메시지라면 채널 옵션도 선택해 주십시오.',
    );
  }

  db()
    .prepare(
      `INSERT INTO reaction_role_messages (message_id, guild_id, channel_id) VALUES (?, ?, ?)
       ON CONFLICT(message_id) DO NOTHING`,
    )
    .run(message.id, guildId, message.channelId);
  db()
    .prepare(
      `INSERT INTO reaction_role_current (guild_id, message_id) VALUES (?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET message_id = excluded.message_id`,
    )
    .run(guildId, message.id);

  return interaction.reply({
    content: '역할 지급 메시지로 정했습니다, 선생님. 이제 /역할지급 이모지 로 이모지와 역할을 연결해 주십시오.',
    embeds: [summaryEmbed(getMessage(message.id)!)],
    allowedMentions: noMention,
  });
}

// ───────────────────────── /역할지급 이모지 ─────────────────────────
export async function setEmoji(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!canManage(interaction)) return ephemeral(interaction, '역할 관리 권한이 있는 선생님만 사용할 수 있습니다.');

  const guild = interaction.guild!;
  const current = getCurrent(guild.id);
  if (!current) return ephemeral(interaction, '선생님, 먼저 /역할지급 메세지 로 역할을 지급할 메시지를 정해 주십시오.');

  const emoji = parseEmoji(interaction.options.getString('이모지', true).trim());
  if (!emoji) return ephemeral(interaction, '선생님, 이모지를 하나만 입력해 주십시오. (예: 👍 또는 서버 이모지)');

  const channel = await guild.channels.fetch(current.channel_id).catch(() => null);
  const message = channel?.isTextBased() ? await channel.messages.fetch(current.message_id).catch(() => null) : null;
  if (!message) {
    removeMessage(current.message_id);
    return ephemeral(interaction, '선생님, 역할 지급 메시지가 삭제된 것 같습니다. /역할지급 메세지 로 다시 정해 주십시오.');
  }

  const role = interaction.options.getRole('역할');

  // 역할을 비우면 이 이모지 연결을 지워요.
  if (!role) {
    const removed = db()
      .prepare('DELETE FROM reaction_roles WHERE message_id = ? AND emoji_key = ?')
      .run(current.message_id, emoji.key);
    if (!removed.changes) return ephemeral(interaction, `선생님, ${emoji.display} 에 연결된 역할이 없습니다.`);
    await message.reactions.cache
      .find((r) => reactionKey(r) === emoji.key)
      ?.users.remove(interaction.client.user.id)
      .catch(() => {});
    return interaction.reply({
      content: `${emoji.display} 연결을 삭제했습니다, 선생님.`,
      embeds: [summaryEmbed(current)],
      allowedMentions: noMention,
    });
  }

  const guildRole = guild.roles.cache.get(role.id);
  if (!guildRole || guildRole.id === guild.id || guildRole.managed) {
    return ephemeral(interaction, '선생님, 이 역할은 지급할 수 없습니다. (@everyone 이나 봇/연동 역할은 사용할 수 없습니다)');
  }
  if (!guildRole.editable) {
    return ephemeral(
      interaction,
      `아마네가 <@&${guildRole.id}> 역할을 지급할 수 없습니다. (아마네의 역할이 해당 역할보다 위에 있고, 역할 관리 권한이 있어야 합니다)`,
    );
  }

  // 반응을 직접 달아 보면서 쓸 수 있는 이모지인지 확인해요.
  try {
    await message.react(emoji.react);
  } catch {
    return ephemeral(
      interaction,
      '선생님, 이 이모지로 반응을 달 수 없습니다. 이 서버의 이모지나 기본 이모지인지, 아마네에게 반응 추가 권한이 있는지 확인해 주십시오.',
    );
  }

  db()
    .prepare(
      `INSERT INTO reaction_roles (message_id, emoji_key, emoji, role_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, emoji_key) DO UPDATE SET emoji = excluded.emoji, role_id = excluded.role_id`,
    )
    .run(current.message_id, emoji.key, emoji.display, guildRole.id);

  return interaction.reply({
    content: `${emoji.display} 을(를) 누르면 <@&${guildRole.id}> 역할을 지급하겠습니다, 선생님.`,
    embeds: [summaryEmbed(current)],
    allowedMentions: noMention,
  });
}

// ───────────────────────── /역할지급 설정 ─────────────────────────
export async function configure(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!canManage(interaction)) return ephemeral(interaction, '역할 관리 권한이 있는 선생님만 사용할 수 있습니다.');

  const current = getCurrent(interaction.guildId!);
  if (!current) return ephemeral(interaction, '선생님, 먼저 /역할지급 메세지 로 역할을 지급할 메시지를 정해 주십시오.');

  const toggle = interaction.options.getBoolean('토글');
  const unique = interaction.options.getBoolean('하나만');

  if (toggle !== null) {
    db().prepare('UPDATE reaction_role_messages SET toggle = ? WHERE message_id = ?').run(toggle ? 1 : 0, current.message_id);
  }
  if (unique !== null) {
    db()
      .prepare('UPDATE reaction_role_messages SET unique_role = ? WHERE message_id = ?')
      .run(unique ? 1 : 0, current.message_id);
  }

  const changed = toggle !== null || unique !== null;
  return interaction.reply({
    content: changed ? '설정을 변경했습니다, 선생님.' : '현재 설정입니다, 선생님.',
    embeds: [summaryEmbed(getMessage(current.message_id)!)],
    allowedMentions: noMention,
  });
}

// ───────────────────────── 반응 처리 ─────────────────────────
async function onReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  added: boolean,
): Promise<void> {
  if (user.bot) return;
  const setup = getMessage(reaction.message.id);
  if (!setup) return;
  if (!added && !setup.toggle) return; // 토글이 꺼져 있으면 반응을 취소해도 역할을 유지해요.

  try {
    if (reaction.partial) reaction = await reaction.fetch();
    const pairs = getPairs(setup.message_id);
    const pair = pairs.find((p) => p.emoji_key === reactionKey(reaction));
    if (!pair) return;

    const guild: Guild | null = reaction.message.guild;
    if (!guild) return;
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) return;

    if (!added) {
      if (member.roles.cache.has(pair.role_id)) await member.roles.remove(pair.role_id, '반응 역할: 반응 취소');
      return;
    }

    if (!member.roles.cache.has(pair.role_id)) await member.roles.add(pair.role_id, '반응 역할: 반응 추가');

    // 하나만 선택: 이 메시지의 다른 역할과 다른 반응을 치워요.
    if (setup.unique_role) {
      const others = pairs.filter((p) => p.emoji_key !== pair.emoji_key);
      const toRemove = others.map((p) => p.role_id).filter((id) => id !== pair.role_id && member.roles.cache.has(id));
      if (toRemove.length) await member.roles.remove(toRemove, '반응 역할: 하나만 선택');

      const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
      for (const r of message.reactions.cache.values()) {
        if (reactionKey(r) === pair.emoji_key) continue;
        if (!others.some((p) => p.emoji_key === reactionKey(r))) continue;
        await r.users.remove(user.id).catch(() => {});
      }
    }
  } catch (err) {
    console.error('[반응 역할] 처리 실패:', err instanceof Error ? err.message : err);
  }
}

// ───────────────────────── 등록 ─────────────────────────
export function register(client: Client): void {
  client.on('messageReactionAdd', (reaction, user) => void onReaction(reaction, user, true));
  client.on('messageReactionRemove', (reaction, user) => void onReaction(reaction, user, false));
  // 역할 지급 메시지가 지워지면 설정도 지워요.
  client.on('messageDelete', (message) => {
    if (getMessage(message.id)) removeMessage(message.id);
  });
}
