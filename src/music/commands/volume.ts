import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral } from '../utils';

const OPTION = '크기';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.volume)
    .setDescription(i18n.__('volume.description'))
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((option) => option.setName(OPTION).setDescription(i18n.__('volume.args.volume'))),
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);
    const member = interaction.guild!.members.cache.get(interaction.user.id);
    const volumeArg = interaction.options.getInteger(OPTION);

    if (!queue) {
      return interaction.reply({ content: i18n.__('volume.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (volumeArg === null || volumeArg === queue.volume) {
      return interaction
        .reply({ content: i18n.__mf('volume.currentVolume', { volume: queue.volume }) })
        .catch(console.error);
    }

    if (isNaN(volumeArg)) {
      return interaction.reply({ content: i18n.__('volume.errorNotNumber'), flags: ephemeral }).catch(console.error);
    }

    if (volumeArg > 100 || volumeArg < 0) {
      return interaction.reply({ content: i18n.__('volume.errorNotValid'), flags: ephemeral }).catch(console.error);
    }

    queue.setVolume(volumeArg);

    return interaction.reply({ content: i18n.__mf('volume.result', { arg: volumeArg }) }).catch(console.error);
  },
};

export default command;
