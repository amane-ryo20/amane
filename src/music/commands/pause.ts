import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.pause)
    .setDescription(i18n.__('pause.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    const member = interaction.guild!.members.cache.get(interaction.user.id);
    const queue = queues.get(interaction.guild!.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('pause.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (queue.pause()) {
      return safeReply(interaction, i18n.__mf('pause.result', { author: interaction.user.id }));
    }

    return interaction.reply({ content: i18n.__('pause.errorAlready'), flags: ephemeral }).catch(console.error);
  },
};

export default command;
