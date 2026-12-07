import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type CommandInteraction,
  type GuildMember,
  type PermissionResolvable,
} from 'discord.js';
import type { MusicCommand } from './types';

export const videoPattern = /^(https?:\/\/)?(www\.)?(m\.|music\.)?(youtube\.com|youtu\.?be)\/.+$/;
export const playlistPattern = /^.*(list=)([^#&?]*).*/;
export const isURL =
  /^https?:\/\/(www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&//=]*)/;

/** 유저가 봇과 같은 음성 채널에 있을 때만 대기열을 조작할 수 있어요. */
export const canModifyQueue = (member: GuildMember): boolean =>
  member.voice.channelId === member.guild.members.me!.voice.channelId;

export const ephemeral = MessageFlags.Ephemeral;

export const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** 이미 응답했으면 followUp, 아니면 reply 로 보내요. */
export async function safeReply(interaction: CommandInteraction | ButtonInteraction, content: string): Promise<void> {
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(content);
    } else {
      await interaction.reply(content);
    }
  } catch (error) {
    console.error(error);
  }
}

// ───────────────────────── 권한 확인 ─────────────────────────
const PERMISSION_NAMES: Record<string, string> = {
  Connect: '음성 채널 연결',
  Speak: '음성 채널에서 말하기',
};

export class MissingPermissionsException extends Error {
  constructor(public readonly permissions: string[]) {
    super(`Missing permissions: ${permissions.join(', ')}`);
    this.name = 'MissingPermissionsException';
  }

  /** 화면에 보여 줄 한국어 권한 이름 */
  get readable(): string {
    return this.permissions.map((p) => PERMISSION_NAMES[p] ?? p).join(', ');
  }
}

export async function checkPermissions(
  command: MusicCommand,
  interaction: ChatInputCommandInteraction,
): Promise<{ result: boolean; missing: string[] }> {
  if (!command.permissions) return { result: true, missing: [] };

  const me = await interaction.guild!.members.fetch({ user: interaction.client.user.id });
  const missing = me.permissions.missing(command.permissions as PermissionResolvable[]);
  return { result: missing.length === 0, missing };
}
