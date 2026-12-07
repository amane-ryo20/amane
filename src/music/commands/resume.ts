import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.resume)
    .setDescription(i18n.__('resume.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('resume.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (queue.resume()) {
      return safeReply(interaction, i18n.__mf('resume.resultNotPlaying', { author: interaction.user.id }));
    }

    return interaction.reply({ content: i18n.__('resume.errorPlaying'), flags: ephemeral }).catch(console.error);
  },
};

export default command;
