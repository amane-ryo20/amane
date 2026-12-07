import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { Song } from '../structs/Song';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral } from '../utils';

const OPTION = '번호';
const pattern = /^[0-9]{1,2}(\s*,\s*[0-9]{1,2})*$/;

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.remove)
    .setDescription(i18n.__('remove.description'))
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('remove.args.slot')).setRequired(true),
    ),
  execute(interaction: ChatInputCommandInteraction) {
    const member = interaction.guild!.members.cache.get(interaction.user.id);
    const removeArgs = interaction.options.getString(OPTION);

    const queue = queues.get(interaction.guild!.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('remove.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (!removeArgs || !pattern.test(removeArgs)) {
      return interaction.reply({ content: i18n.__('remove.usageReply'), flags: ephemeral }).catch(console.error);
    }

    // "2,3" 처럼 여러 번호를 한 번에 지울 수 있어요.
    const slots = new Set(removeArgs.split(',').map((arg) => parseInt(arg, 10)));
    const removed: Song[] = [];

    queue.songs = queue.songs.filter((song, index) => {
      if (slots.has(index + 1)) {
        removed.push(song);
        return false;
      }
      return true;
    });

    if (!removed.length) {
      return interaction.reply({ content: i18n.__('remove.usageReply'), flags: ephemeral }).catch(console.error);
    }

    return interaction
      .reply(
        i18n.__mf('remove.result', {
          title: removed.map((song) => song.title).join('\n'),
          author: interaction.user.id,
        }),
      )
      .catch(console.error);
  },
};

export default command;
