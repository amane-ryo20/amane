// /프로필 : 선생님의 프로필(계정 생성일, 서버 참여일, 역할, 레벨)과 받은 후기를 보여줘요.
// /후기 작성   : 다른 선생님에게 후기를 남겨요. (한 사람에게 하나, 다시 쓰면 고쳐져요)
// /후기 삭제 : 내가 남긴 후기를 지워요. 메시지 관리 권한이 있으면 다른 사람이 쓴 후기도 지울 수 있어요.
import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type PartialGuildMember,
  type User,
} from 'discord.js';
import { getDb } from './db';
import { CURRENCY, getMember, levelInfo } from './leveling';

export const MAX_REVIEW_LENGTH = 150;
const SHOW_REVIEWS = 5; // 프로필에 보여 줄 최근 후기 수

const noMention = { parse: [] as [] };

// ───────────────────────── DB ─────────────────────────
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      -- 서버별 후기. 한 작성자는 한 대상에게 하나만 남길 수 있어요.
      CREATE TABLE IF NOT EXISTS reviews (
        guild_id   TEXT NOT NULL,
        target_id  TEXT NOT NULL,
        author_id  TEXT NOT NULL,
        content    TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, target_id, author_id)
      );
      CREATE INDEX IF NOT EXISTS reviews_target ON reviews (guild_id, target_id, created_at);
    `);
    tableReady = true;
  }
  return d;
}

interface Review {
  author_id: string;
  content: string;
  created_at: number;
}

/** 후기를 남기거나 고쳐요. 원래 있던 후기를 고쳤으면 true */
function upsertReview(guildId: string, targetId: string, authorId: string, content: string): boolean {
  const existed = db()
    .prepare('SELECT 1 FROM reviews WHERE guild_id = ? AND target_id = ? AND author_id = ?')
    .get(guildId, targetId, authorId);
  db()
    .prepare(
      `INSERT INTO reviews (guild_id, target_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, target_id, author_id) DO UPDATE SET content = excluded.content, created_at = excluded.created_at`,
    )
    .run(guildId, targetId, authorId, content, Date.now());
  return !!existed;
}

function deleteReview(guildId: string, targetId: string, authorId: string): boolean {
  const result = db()
    .prepare('DELETE FROM reviews WHERE guild_id = ? AND target_id = ? AND author_id = ?')
    .run(guildId, targetId, authorId);
  return Number(result.changes) > 0;
}

function reviewsOf(guildId: string, targetId: string): { list: Review[]; total: number } {
  const list = db()
    .prepare(
      'SELECT author_id, content, created_at FROM reviews WHERE guild_id = ? AND target_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(guildId, targetId, SHOW_REVIEWS) as unknown as Review[];
  const { total } = db()
    .prepare('SELECT COUNT(*) AS total FROM reviews WHERE guild_id = ? AND target_id = ?')
    .get(guildId, targetId) as unknown as { total: number };
  return { list, total: Number(total) };
}

// ───────────────────────── 글자 정리 ─────────────────────────
/**
 * 후기 내용을 한 줄로 정리해요.
 * 줄바꿈은 공백으로, 마크다운 기호는 글자 그대로 보이게, 멘션은 알림이 안 가도록 막아요.
 */
function sanitize(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\*_~`|>#\[\]()-])/g, '\\$1')
    .replace(/@/g, '@​');
}

const ts = (ms: number, style: 'D' | 'R' | 'd') => `<t:${Math.floor(ms / 1000)}:${style}>`;

// ───────────────────────── /후기 작성 ─────────────────────────
export async function writeReview(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const target = interaction.options.getUser('선생님', true);
  const raw = interaction.options.getString('내용', true);
  const content = raw.replace(/\s+/g, ' ').trim();

  if (target.id === interaction.user.id) {
    return interaction.reply({ content: '선생님, 자기 자신에게는 후기를 남길 수 없습니다.', flags: MessageFlags.Ephemeral });
  }
  if (target.bot) {
    return interaction.reply({ content: '봇에게는 후기를 남길 수 없습니다, 선생님.', flags: MessageFlags.Ephemeral });
  }
  if (!content) {
    return interaction.reply({ content: '후기 내용을 입력해 주십시오, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const edited = upsertReview(interaction.guildId!, target.id, interaction.user.id, content.slice(0, MAX_REVIEW_LENGTH));
  return interaction.reply({
    content: edited
      ? `<@${target.id}> 선생님에게 남긴 후기를 수정했습니다.`
      : `<@${target.id}> 선생님에게 후기를 남겼습니다. \`/프로필\` 에서 확인할 수 있습니다.`,
    allowedMentions: noMention,
  });
}

// ───────────────────────── /후기 삭제 ─────────────────────────
export async function removeReview(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const target = interaction.options.getUser('선생님', true);
  const author = interaction.options.getUser('작성자') ?? interaction.user;

  if (author.id !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
    return interaction.reply({
      content: '다른 선생님이 작성한 후기는 "메시지 관리" 권한이 있어야 삭제할 수 있습니다.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const removed = deleteReview(interaction.guildId!, target.id, author.id);
  if (!removed) {
    return interaction.reply({
      content:
        author.id === interaction.user.id
          ? `<@${target.id}> 선생님에게 남긴 후기가 없습니다.`
          : `<@${author.id}> 선생님이 <@${target.id}> 선생님에게 남긴 후기가 없습니다.`,
      allowedMentions: noMention,
      flags: MessageFlags.Ephemeral,
    });
  }

  return interaction.reply({
    content:
      author.id === interaction.user.id
        ? `<@${target.id}> 선생님에게 남긴 후기를 삭제했습니다.`
        : `<@${author.id}> 선생님이 <@${target.id}> 선생님에게 남긴 후기를 삭제했습니다.`,
    allowedMentions: noMention,
  });
}

// ───────────────────────── /프로필 ─────────────────────────
export async function showProfile(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const picked = interaction.options.getUser('선생님') ?? interaction.user;
  const member = await interaction.guild!.members.fetch(picked.id).catch(() => null);
  const embed = await buildProfileEmbed(interaction.guild!, picked, member);
  return interaction.reply({ embeds: [embed], allowedMentions: noMention });
}

/**
 * 프로필 임베드를 만들어요. (/프로필, 입장/퇴장 안내에서 같이 써요)
 * member 가 없으면 "서버에 없는 선생님" 으로 보여 줘요.
 */
export async function buildProfileEmbed(
  guild: Guild,
  pickedUser: User,
  member: GuildMember | PartialGuildMember | null,
): Promise<EmbedBuilder> {
  const guildId = guild.id;
  // 배너는 fetch 해야 받아 와져요.
  const user = await pickedUser.fetch().catch(() => pickedUser);

  const lines: string[] = [];
  lines.push(`**계정 생성일** · ${ts(user.createdTimestamp, 'D')} (${ts(user.createdTimestamp, 'R')})`);

  if (member) {
    if (member.joinedTimestamp) {
      lines.push(`**서버 참여일** · ${ts(member.joinedTimestamp, 'D')} (${ts(member.joinedTimestamp, 'R')})`);
    }
    const roles = member.roles.cache
      .filter((r) => r.id !== guildId) // @everyone 제외
      .sort((a, b) => b.position - a.position)
      .map((r) => `<@&${r.id}>`);
    if (roles.length) {
      const shown = roles.slice(0, 10).join(' ');
      lines.push(`**역할** · ${shown}${roles.length > 10 ? ` 외 ${roles.length - 10}개` : ''}`);
    }
  } else {
    lines.push('현재 이 서버에 없는 선생님입니다.');
  }

  if (!user.bot) {
    const m = getMember(guildId, user.id);
    lines.push(`**레벨** · ${levelInfo(m.points).level} (포인트 ${m.points} · ${CURRENCY} ${m.credits})`);
  }

  // 후기는 맨 아래에 작은 글씨(-#)로 보여 줘요.
  const { list, total } = reviewsOf(guildId, user.id);
  lines.push('');
  if (!list.length) {
    lines.push('-# 아직 받은 후기가 없습니다.');
  } else {
    lines.push(`-# 받은 후기 ${total}개${total > list.length ? ` · 최근 ${list.length}개` : ''}`);
    for (const r of list) {
      lines.push(`-# 「${sanitize(r.content)}」 · <@${r.author_id}> · ${ts(r.created_at, 'd')}`);
    }
  }

  const embed = new EmbedBuilder()
    .setAuthor({ name: member?.displayName ?? user.displayName, iconURL: user.displayAvatarURL() })
    .setTitle(user.username)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(lines.join('\n').slice(0, 4096))
    .setColor(member?.displayHexColor && member.displayHexColor !== '#000000' ? member.displayHexColor : '#5BC0EB');

  const banner = user.bannerURL({ size: 1024 });
  if (banner) embed.setImage(banner);

  return embed;
}
