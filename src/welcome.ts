// 입장/퇴장 안내: 사람이 들어오거나 나가면 정해 둔 채널에 그 사람의 프로필을 올려요. (멘션 알림 없음)
// /입퇴장 채널 로 채널을 정하기 전에는 아무것도 올리지 않아요. (봇이 들어오고 나가는 건 알리지 않아요)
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
      ? `어서 오십시오, <@${user.id}> 선생님. 서버에 입장하셨습니다.`
      : `<@${user.id}> (${user.username}) 선생님이 서버에서 퇴장하셨습니다.`;

    await channel.send({
      content,
      embeds: [embed],
      // 아무에게도 알림이 가지 않아요. (@everyone, 들어오고 나간 사람, 프로필 속 역할/후기 작성자 모두)
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    console.error('[입퇴장] 안내 실패:', err instanceof Error ? err.message : err);
  }
}

// ───────────────────────── /입퇴장 채널 ─────────────────────────
export async function setChannel(interaction: ChatInputCommandInteraction): Promise<unknown> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({ content: '관리자만 사용할 수 있는 명령어입니다, 선생님.', flags: MessageFlags.Ephemeral });
  }

  const guildId = interaction.guildId!;
  const input = interaction.options.getString('채널아이디', true).trim();
  if (input === '해제') {
    setChannelId(guildId, null);
    return interaction.reply({ content: '이제 입장/퇴장 안내를 게시하지 않겠습니다.' });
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
  const perms = me ? channel.permissionsFor(me) : null;
  if (perms && !perms.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    return interaction.reply({
      content: `선생님, 아마네에게 <#${channel.id}> 에 메시지(임베드)를 보낼 권한이 없습니다. 권한을 먼저 확인해 주십시오.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  setChannelId(guildId, channel.id);

  return interaction.reply({
    content: `앞으로 선생님들이 입장하거나 퇴장할 때 <#${channel.id}> 에 프로필을 게시하겠습니다.`,
    allowedMentions: { parse: [] },
  });
}

// ───────────────────────── 등록 ─────────────────────────
export function register(client: Client): void {
  client.on('guildMemberAdd', (member) => void announce(member, true));
  client.on('guildMemberRemove', (member) => void announce(member, false));
}
