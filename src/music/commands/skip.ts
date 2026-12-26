import { SlashCommandSubcommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues, subName } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';

const command: MusicCommand = {
  data: new SlashCommandSubcommandBuilder()
    .setName(subName(CMD.skip))
    .setDescription(i18n.__('skip.description')),
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('skip.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    queue.skip();

    return safeReply(interaction, i18n.__mf('skip.result', { author: interaction.user.id }));
  },
};

export default command;
