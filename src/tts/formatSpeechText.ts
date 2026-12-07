// 메시지 속 멘션(<@id>, <@&id>, <#id>)을 실제 이름으로 바꿔서 읽기 좋게 만들어요.
const USER_MENTION_PATTERN = /<@!?(\d{17,20})>/g;
const ROLE_MENTION_PATTERN = /<@&(\d{17,20})>/g;
const CHANNEL_MENTION_PATTERN = /<#(\d{17,20})>/g;

type MentionableMessage = {
  content: string;
  guild: {
    members: {
      cache: { get(id: string): { displayName: string } | undefined };
      fetch(id: string): Promise<{ displayName: string }>;
    };
    roles: {
      cache: { get(id: string): { name: string } | undefined };
      fetch(id: string): Promise<{ name: string } | null>;
    };
    channels: {
      cache: { get(id: string): unknown };
      fetch(id: string): Promise<unknown>;
    };
  } | null;
  mentions: {
    members: { get(id: string): { displayName: string } | undefined } | null;
    users: { get(id: string): { displayName: string } | undefined };
    roles: { get(id: string): { name: string } | undefined };
    channels: { get(id: string): unknown };
  };
  client: {
    users: {
      cache: { get(id: string): { displayName: string } | undefined };
      fetch(id: string): Promise<{ displayName: string }>;
    };
    channels: {
      cache: { get(id: string): unknown };
    };
  };
};

function collectIds(text: string, pattern: RegExp): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const id = match[1];
    if (id) ids.add(id);
  }
  return [...ids];
}

function getChannelName(channel: unknown): string | undefined {
  if (
    channel &&
    typeof channel === 'object' &&
    'name' in channel &&
    typeof channel.name === 'string' &&
    channel.name.length > 0
  ) {
    return channel.name;
  }
  return undefined;
}

async function resolveMemberName(message: MentionableMessage, userId: string): Promise<string | undefined> {
  const cachedMember = message.mentions.members?.get(userId) ?? message.guild?.members.cache.get(userId);
  if (cachedMember?.displayName) return cachedMember.displayName;

  if (message.guild) {
    const fetchedMember = await message.guild.members.fetch(userId).catch(() => null);
    if (fetchedMember?.displayName) return fetchedMember.displayName;
  }

  const cachedUser = message.mentions.users.get(userId) ?? message.client.users.cache.get(userId);
  if (cachedUser?.displayName) return cachedUser.displayName;

  const fetchedUser = await message.client.users.fetch(userId).catch(() => null);
  return fetchedUser?.displayName;
}

async function resolveRoleName(message: MentionableMessage, roleId: string): Promise<string | undefined> {
  const cachedRole = message.mentions.roles.get(roleId) ?? message.guild?.roles.cache.get(roleId);
  if (cachedRole?.name) return cachedRole.name;

  if (message.guild) {
    const fetchedRole = await message.guild.roles.fetch(roleId).catch(() => null);
    if (fetchedRole?.name) return fetchedRole.name;
  }

  return undefined;
}

async function resolveChannelName(message: MentionableMessage, channelId: string): Promise<string | undefined> {
  const cachedName =
    getChannelName(message.mentions.channels.get(channelId)) ??
    getChannelName(message.guild?.channels.cache.get(channelId)) ??
    getChannelName(message.client.channels.cache.get(channelId));
  if (cachedName) return cachedName;

  if (message.guild) {
    const fetchedChannel = await message.guild.channels.fetch(channelId).catch(() => null);
    return getChannelName(fetchedChannel);
  }

  return undefined;
}

export async function formatSpeechText(
  message: MentionableMessage,
  content: string = message.content,
): Promise<string> {
  const userIds = collectIds(content, USER_MENTION_PATTERN);
  const roleIds = collectIds(content, ROLE_MENTION_PATTERN);
  const channelIds = collectIds(content, CHANNEL_MENTION_PATTERN);

  const [userEntries, roleEntries, channelEntries] = await Promise.all([
    Promise.all(userIds.map(async (id) => [id, await resolveMemberName(message, id)] as const)),
    Promise.all(roleIds.map(async (id) => [id, await resolveRoleName(message, id)] as const)),
    Promise.all(channelIds.map(async (id) => [id, await resolveChannelName(message, id)] as const)),
  ]);

  const userNames = new Map(userEntries);
  const roleNames = new Map(roleEntries);
  const channelNames = new Map(channelEntries);

  return content
    .replace(USER_MENTION_PATTERN, (match, id: string) => userNames.get(id) ?? match)
    .replace(ROLE_MENTION_PATTERN, (match, id: string) => roleNames.get(id) ?? match)
    .replace(CHANNEL_MENTION_PATTERN, (match, id: string) => channelNames.get(id) ?? match)
    .trim();
}
