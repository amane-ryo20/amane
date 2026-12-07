import {
  EmbedBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { commands as alarmCommands } from '../../commands';
import { CMD, musicCommands } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';

const line = (name: string, description: string) => `**/${name}**  ${description}`;

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.help)
    .setDescription(i18n.__('help.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    // 알람/숙제/핑 같은 기본 명령어 + 음악 명령어(도움말 자신은 제외)를 나눠서 보여 드려요.
    // 우클릭 앱 명령어(어록 저장 등)는 설명이 없어서 따로 안내해요.
    const misc = alarmCommands.map((c) =>
      'description' in c ? line(c.name, c.description) : `**메시지 우클릭 > 앱 > ${c.name}**`,
    );
    const music = [...musicCommands.values()]
      .filter((c) => c.data.name !== CMD.help)
      .map((c) => line(c.data.name, c.data.description));

    const embed = new EmbedBuilder()
      .setTitle(i18n.__mf('help.embedTitle', { botname: interaction.client.user.username }))
      .setDescription(
        [
          i18n.__('help.embedDescription'),
          '',
          `__${i18n.__('help.groupMisc')}__`,
          ...misc,
          '',
          `__${i18n.__('help.groupMusic')}__`,
          ...music,
        ].join('\n'),
      )
      .setColor('#F8AA2A')
      .setTimestamp();

    return interaction.reply({ embeds: [embed] }).catch(console.error);
  },
};

export default command;
