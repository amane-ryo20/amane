import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.stop)
    .setDescription(i18n.__('stop.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('stop.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    queue.stop();

    return safeReply(interaction, i18n.__mf('stop.result', { author: interaction.user.id }));
  },
};

export default command;
