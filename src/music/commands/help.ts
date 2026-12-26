import {
  ApplicationCommandOptionType,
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

type Node = { type?: number; name: string; description: string; options?: Node[] };

/** 하위 명령어가 있으면 "/알람 설정" 처럼 하나씩 풀어서 보여 드려요. */
function lines(node: Node, prefix = ''): string[] {
  const name = prefix + node.name;
  const subs = (node.options ?? []).filter(
    (o) => o.type === ApplicationCommandOptionType.Subcommand || o.type === ApplicationCommandOptionType.SubcommandGroup,
  );
  return subs.length ? subs.flatMap((o) => lines(o, `${name} `)) : [line(name, node.description)];
}

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.help)
    .setDescription(i18n.__('help.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    // 알람/핑 같은 기본 명령어 + 음악 명령어(도움말 자신은 제외)를 나눠서 보여 드려요.
    // 우클릭 앱 명령어(어록 저장 등)는 설명이 없어서 따로 안내해요.
    const misc = alarmCommands.flatMap((c) =>
      'description' in c ? lines(c as Node) : [`**메시지 우클릭 > 앱 > ${c.name}**`],
    );
    const music = [...musicCommands.entries()]
      .filter(([name]) => name !== CMD.help)
      .map(([name, c]) => line(name, c.data.description));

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
