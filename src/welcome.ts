// 입장/퇴장 안내: 사람이 들어오거나 나가면 정해 둔 채널에 @everyone 과 함께 그 사람의 프로필을 올려요.
// /입퇴장채널 로 채널을 정하기 전에는 아무것도 올리지 않아요. (봇이 들어오고 나가는 건 알리지 않아요)
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type PartialGuildMember,
} from 'discord.js';
import { getDb } from './db';
import { buildProfileEmbed } from './profile';

// ───────────────────────── DB ─────────────────────────
let tableReady = false;
function db() {
  const d = getDb();
  if (!tableReady) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS welcome_channels (
        guild_id   TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL
      );
    `);
    tableReady = true;
  }
  return d;
}

function getChannelId(guildId: string): string | null {
  const row = db().prepare('SELECT channel_id FROM welcome_channels WHERE guild_id = ?').get(guildId) as
    | { channel_id: string }
    | undefined;
  return row?.channel_id ?? null;
}

function setChannelId(guildId: string, channelId: string | null): void {
  if (channelId) {
    db()
      .prepare(
        `INSERT INTO welcome_channels (guild_id, channel_id) VALUES (?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .run(guildId, channelId);
  } else {
    db().prepare('DELETE FROM welcome_channels WHERE guild_id = ?').run(guildId);
  }
}

// ───────────────────────── 안내 보내기 ─────────────────────────
async function announce(member: GuildMember | PartialGuildMember, joined: boolean): Promise<void> {
  if (member.user?.bot) return;

  const channelId = getChannelId(member.guild.id);
  if (!channelId) return;

  try {
    const channel = await member.client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isSendable()) {
      console.error(`[입퇴장] ${member.guild.name} 서버의 채널 ${channelId} 에 보낼 수 없어요.`);
      return;
    }

    const user = member.user ?? (await member.client.users.fetch(member.id));
    const embed = await buildProfileEmbed(member.guild, user, member);
    embed.setColor(joined ? '#57F287' : '#ED4245');

    const content = joined
      ? `@everyone <@${user.id}> 선생님이 서버에 들어왔어요! 모두 반갑게 맞아 주세요!`
      : `@everyone <@${user.id}> (${user.username}) 선생님이 서버를 나갔어요...`;

    await channel.send({
      content,
      embeds: [embed],
      // @everyone 만 알림이 가요. 들어오고 나간 사람, 프로필 속 역할/후기 작성자에게는 알림이 가지 않아요.
      allowedMentions: { parse: ['everyone'] },
    });
  } catch (err) {
    console.error('[입퇴장] 안내 실패:', err instanceof Error ? err.message : err);
  }
}

// ───────────────────────── /입퇴장채널 ─────────────────────────
export async function setChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '관리자만 쓸 수 있는 명령어예요, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const guildId = interaction.guildId!;
  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    setChannelId(guildId, null);
    return interaction.reply({ content: '이제 입장/퇴장 안내를 올리지 않을게요.' });
  }

  const id = input.replace(/[<#>]/g, '');
  const channel = /^\d{15,25}$/.test(id) ? await interaction.guild!.channels.fetch(id).catch(() => null) : null;
  if (!channel || channel.type === ChannelType.GuildCategory || !channel.isSendable()) {
    return interaction.reply({
      content: '선생님, 이 서버에서 그 ID의 채팅 채널을 찾지 못했어요. 채널 우클릭 > ID 복사로 다시 넣어 주세요.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const me = interaction.guild!.members.me;
  const perms = me ? channel.permissionsFor(me) : null;
  if (perms && !perms.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    return interaction.reply({
      content: `선생님, 아로나가 <#${channel.id}> 에 메시지(임베드)를 보낼 권한이 없어요. 권한을 먼저 확인해 주세요.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  setChannelId(guildId, channel.id);

  // "@everyone 멘션" 권한이 없으면 글자는 나가지만 알림이 안 가요.
  const canPing = perms?.has(PermissionFlagsBits.MentionEveryone) ?? true;
  return interaction.reply({
    content:
      `앞으로 선생님들이 들어오고 나갈 때 <#${channel.id}> 에 @everyone 과 함께 프로필을 올릴게요!` +
      (canPing
        ? ''
        : '\n다만 아로나에게 그 채널의 "@everyone, @here, 모든 역할 멘션하기" 권한이 없어서 지금은 알림이 가지 않아요. 권한을 주세요!'),
    allowedMentions: { parse: [] },
  });
}

// ───────────────────────── 등록 ─────────────────────────
export function register(client: Client): void {
  client.on('guildMemberAdd', (member) => void announce(member, true));
  client.on('guildMemberRemove', (member) => void announce(member, false));
}
