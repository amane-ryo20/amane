// /차단 : 유저 ID 로 서버에서 차단해요. 서버에 없는 사람도 미리 차단할 수 있어요.
// (서버에 있는 멤버도 차단할 수 있지만, 그때는 역할 순서를 확인해요)
import {
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type GuildMember,
} from 'discord.js';

const noMention = { parse: [] as [] };
const ID_PATTERN = /^\d{17,20}$/;

export async function ban(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const guild = interaction.guild;
  if (!guild) return interaction.reply({ content: '서버에서만 쓸 수 있는 명령어예요, 선생님.' });

  // 서버 설정에서 명령어 권한을 바꿔도, 차단 권한이 없는 사람은 못 쓰게 한 번 더 확인해요.
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
    return interaction.reply({ content: '선생님에게 "멤버 차단하기" 권한이 없어서 쓸 수 없어요.' });
  }

  // <@123> 처럼 멘션을 붙여 넣어도 숫자만 꺼내 써요.
  const userId = interaction.options.getString('아이디', true).replace(/[<@!>\s]/g, '');
  const reason = interaction.options.getString('사유')?.trim() || '사유 없음';
  const deleteDays = interaction.options.getInteger('메시지삭제') ?? 0;

  if (!ID_PATTERN.test(userId)) {
    return interaction.reply({ content: '선생님, 유저 ID 는 17~20자리 숫자예요. 다시 확인해 주세요!' });
  }
  if (userId === interaction.user.id) {
    return interaction.reply({ content: '선생님, 자기 자신은 차단할 수 없어요...!' });
  }
  if (userId === interaction.client.user.id) {
    return interaction.reply({ content: '아, 아로나를 차단하시려고요...? 그건 안 돼요, 선생님!' });
  }
  if (userId === guild.ownerId) {
    return interaction.reply({ content: '서버 주인은 차단할 수 없어요, 선생님.' });
  }

  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.BanMembers)) {
    return interaction.reply({ content: '아로나에게 "멤버 차단하기" 권한이 없어요. 서버 설정에서 권한을 주세요, 선생님!' });
  }

  // 서버에 있는 멤버라면 역할 순서를 확인해요.
  const target = await guild.members.fetch(userId).catch(() => null);
  if (target) {
    const executor = interaction.member as GuildMember;
    if (guild.ownerId !== executor.id && target.roles.highest.position >= executor.roles.highest.position) {
      return interaction.reply({
        content: `<@${userId}> 선생님은 선생님과 같거나 더 높은 역할이라 차단할 수 없어요.`,
        allowedMentions: noMention,
      });
    }
    if (!target.bannable) {
      return interaction.reply({
        content: `<@${userId}> 선생님의 역할이 아로나보다 높아서 차단할 수 없어요. 아로나의 역할을 더 위로 올려 주세요!`,
        allowedMentions: noMention,
      });
    }
  }

  // 이미 차단된 유저인지 확인해요.
  const already = await guild.bans.fetch({ user: userId, force: true }).catch(() => null);
  if (already) {
    return interaction.reply({
      content: `<@${userId}> (\`${userId}\`) 선생님은 이미 차단되어 있어요.`,
      allowedMentions: noMention,
    });
  }

  await interaction.deferReply();

  try {
    // 감사 로그에는 아로나가 실행한 것으로 남아서, 사유에 명령어를 쓴 사람을 같이 적어요.
    await guild.bans.create(userId, {
      reason: `${reason} (실행: ${interaction.user.tag} / ${interaction.user.id})`.slice(0, 512),
      deleteMessageSeconds: deleteDays * 24 * 60 * 60,
    });
  } catch (err) {
    const unknownUser = err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownUser;
    console.error('[차단] 실패:', err instanceof Error ? err.message : err);
    return interaction.editReply({
      content: unknownUser
        ? `\`${userId}\` 에 해당하는 유저를 찾을 수 없어요. ID 를 다시 확인해 주세요, 선생님.`
        : '앗, 차단하지 못했어요. 아로나의 권한과 역할 순서를 확인해 주세요, 선생님.',
    });
  }

  const user = await interaction.client.users.fetch(userId).catch(() => null);
  const name = user ? `${user.tag}` : '알 수 없는 유저';
  return interaction.editReply({
    content:
      `<@${userId}> (${name} / \`${userId}\`) 선생님을 서버에서 차단했어요.\n` +
      `사유: ${reason}${deleteDays ? `\n최근 ${deleteDays}일간의 메시지도 지웠어요.` : ''}`,
    allowedMentions: noMention,
  });
}
