import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral } from '../utils';

const OPTION = '번호';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.skipto)
    .setDescription(i18n.__('skipto.description'))
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('skipto.args.number')).setRequired(true),
    ),
  execute(interaction: ChatInputCommandInteraction) {
    const slot = interaction.options.getInteger(OPTION);
    const member = interaction.guild!.members.cache.get(interaction.user.id);

    if (!slot || isNaN(slot)) {
      return interaction
        .reply({ content: i18n.__('skipto.usageReply'), flags: ephemeral })
        .catch(console.error);
    }

    const queue = queues.get(interaction.guild!.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('skipto.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (slot > queue.songs.length) {
      return interaction
        .reply({ content: i18n.__mf('skipto.errorNotValid', { length: queue.songs.length }), flags: ephemeral })
        .catch(console.error);
    }

    if (queue.loop) {
      for (let i = 0; i < slot - 2; i++) {
        queue.songs.push(queue.songs.shift()!);
      }
    } else {
      queue.songs = queue.songs.slice(slot - 2);
    }

    queue.skip();

    return interaction
      .reply({ content: i18n.__mf('skipto.result', { author: interaction.user.id, arg: slot - 1 }) })
      .catch(console.error);
  },
};

export default command;
