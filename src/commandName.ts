import type { ChatInputCommandInteraction } from 'discord.js';

/** 하위 명령어까지 합친 전체 이름을 돌려줘요. (예: "알람 설정", "레벨 초기화 유저", "핑") */
export function fullCommandName(interaction: ChatInputCommandInteraction): string {
  return [
    interaction.commandName,
    interaction.options.getSubcommandGroup(false),
    interaction.options.getSubcommand(false),
  ]
    .filter(Boolean)
    .join(' ');
}
