import type {
  APIApplicationCommandSubcommandOption,
  PermissionResolvable,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
  VoiceBasedChannel,
  CommandInteraction,
  TextChannel,
} from 'discord.js';
import type { Player } from 'shoukaku';

export interface MusicCommand {
  permissions?: PermissionResolvable[];
  /** 같은 유저가 다시 쓸 수 있을 때까지의 대기 시간(초). 기본 1초 */
  cooldown?: number;
  data: {
    name: string;
    description: string;
    toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody | APIApplicationCommandSubcommandOption;
  };
  // 슬래시 명령어뿐 아니라 재생 메시지의 버튼에서도 호출되므로 interaction 타입을 느슨하게 둡니다.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute(interaction: any, ...args: any[]): unknown;
}

export interface QueueOptions {
  interaction: CommandInteraction;
  textChannel: TextChannel;
  /** Lavalink 플레이어 */
  player: Player;
  /** 처음 들어간 음성 채널 ID */
  channelId: string;
}

export type { VoiceBasedChannel };
