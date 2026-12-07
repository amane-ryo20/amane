// 어록 기능
// - 메시지 우클릭 > 앱 > "어록 저장" : 그 메시지를 보낸 선생님과 함께 amane.db 에 저장해요.
// - /어록 선생님:(선택) 어록:(자동완성) : 저장된 어록을 띄워요. 어록을 안 고르면 무작위로 골라요.
import {
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type MessageContextMenuCommandInteraction,
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import { getDb } from './db';

export const SAVE_MENU_NAME = '어록 저장';
const MAX_LENGTH = 1000;
const NONE = '__none__';

interface Quote {
  id: number;
  guild_id: string;
  author_id: string;
  saved_by: string;
  content: string;
  channel_id: string;
  message_id: string;
  created_at: number;
  saved_at: number;
}

const noMention = { parse: [] as [] };

// ───────────────────────── 저장 (메시지 앱 명령어) ─────────────────────────
export async function save(interaction: MessageContextMenuCommandInteraction): Promise<unknown> {
  const msg = interaction.targetMessage;
  const content = msg.content.trim();

  if (!content) {
    return interaction.reply({
      content: '선생님, 텍스트가 없는 메시지는 어록으로 저장할 수 없습니다.',
      flags: MessageFlags.Ephemeral,
    });
  }
  if (content.length > MAX_LENGTH) {
    return interaction.reply({
      content: `선생님, 어록은 ${MAX_LENGTH}자까지 저장할 수 있습니다.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  const result = getDb()
    .prepare(
      `INSERT OR IGNORE INTO quotes
         (guild_id, author_id, saved_by, content, channel_id, message_id, created_at, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      interaction.guildId!,
      msg.author.id,
      interaction.user.id,
      content,
      msg.channelId,
      msg.id,
      msg.createdTimestamp,
      Date.now(),
    );

  if (result.changes === 0) {
    return interaction.reply({ content: '선생님, 이 메시지는 이미 어록에 저장되어 있습니다.', flags: MessageFlags.Ephemeral });
  }

  return interaction.reply({
    content: `<@${msg.author.id}>선생님의 어록을 저장했습니다.\n> ${preview(content, 300)}`,
    allowedMentions: noMention,
  });
}

// ───────────────────────── 보기 (/어록) ─────────────────────────
export async function show(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guildId = interaction.guildId!;
  const user = interaction.options.getUser('선생님');
  const picked = interaction.options.getString('어록');

  let quote: Quote | undefined;
  if (picked && picked !== NONE) {
    quote = getDb()
      .prepare('SELECT * FROM quotes WHERE guild_id = ? AND id = ?')
      .get(guildId, Number(picked)) as unknown as Quote | undefined;
  } else if (user) {
    quote = getDb()
      .prepare('SELECT * FROM quotes WHERE guild_id = ? AND author_id = ? ORDER BY RANDOM() LIMIT 1')
      .get(guildId, user.id) as unknown as Quote | undefined;
  } else {
    quote = getDb()
      .prepare('SELECT * FROM quotes WHERE guild_id = ? ORDER BY RANDOM() LIMIT 1')
      .get(guildId) as unknown as Quote | undefined;
  }

  if (!quote) {
    return interaction.reply({
      content: user
        ? `<@${user.id}>선생님의 어록은 아직 없습니다. 메시지를 우클릭 > 앱 > **${SAVE_MENU_NAME}** 으로 저장해 주십시오.`
        : `저장된 어록이 아직 없습니다. 메시지를 우클릭 > 앱 > **${SAVE_MENU_NAME}** 으로 저장해 주십시오.`,
      allowedMentions: noMention,
    });
  }

  const author = await interaction.client.users.fetch(quote.author_id).catch(() => null);
  const count = (
    getDb()
      .prepare('SELECT COUNT(*) AS n FROM quotes WHERE guild_id = ? AND author_id = ?')
      .get(guildId, quote.author_id) as unknown as { n: number }
  ).n;

  const link = `https://discord.com/channels/${quote.guild_id}/${quote.channel_id}/${quote.message_id}`;
  const embed = new EmbedBuilder()
    .setAuthor({
      name: `${author?.displayName ?? '알 수 없는 선생님'}선생님의 어록`,
      iconURL: author?.displayAvatarURL(),
    })
    .setDescription(`${quote.content}\n\n-# <@${quote.author_id}> · <t:${Math.floor(quote.created_at / 1000)}:D> · [원본](${link})`)
    .setFooter({ text: `#${quote.id} · 이 선생님의 어록 ${count}개` })
    .setColor('#5BC0EB');

  return interaction.reply({ embeds: [embed], allowedMentions: noMention });
}

// ───────────────────────── 자동완성 (/어록 의 "어록") ─────────────────────────
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const focused = interaction.options.getFocused().trim();
  // 선생님을 먼저 골랐다면 그 선생님의 어록만 보여 줘요.
  const authorId = interaction.options.get('선생님')?.value as string | undefined;

  const like = `%${focused.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const rows = (
    authorId
      ? getDb()
          .prepare(
            `SELECT id, content FROM quotes WHERE guild_id = ? AND author_id = ? AND content LIKE ? ESCAPE '\\'
             ORDER BY saved_at DESC LIMIT 25`,
          )
          .all(guildId, authorId, like)
      : getDb()
          .prepare(
            `SELECT id, content FROM quotes WHERE guild_id = ? AND content LIKE ? ESCAPE '\\'
             ORDER BY saved_at DESC LIMIT 25`,
          )
          .all(guildId, like)
  ) as unknown as { id: number; content: string }[];

  if (rows.length === 0) {
    await interaction.respond([{ name: focused ? '일치하는 어록이 없습니다' : '저장된 어록이 없습니다', value: NONE }]);
    return;
  }
  await interaction.respond(rows.map((r) => ({ name: preview(r.content, 100), value: String(r.id) })));
}

/** 줄바꿈을 한 칸으로 바꾸고 길면 자릅니다. */
function preview(text: string, max: number): string {
  const flat = text.replace(/\s*\n\s*/g, ' / ');
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}
