import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral, safeReply } from '../utils';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.loop)
    .setDescription(i18n.__('loop.description'))
    .setContexts(InteractionContextType.Guild),
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('loop.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    queue.loop = !queue.loop;

    const content = i18n.__mf('loop.result', { loop: queue.loop ? i18n.__('common.on') : i18n.__('common.off') });
    return safeReply(interaction, content);
  },
};

export default command;
