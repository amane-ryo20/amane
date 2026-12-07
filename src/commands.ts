import {
  SlashCommandBuilder,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  InteractionContextType,
  PermissionFlagsBits,
} from 'discord.js';
import { MAX_ITEMS, MAX_ITEM_LENGTH } from './homework';
import { SAVE_MENU_NAME } from './quotes';
import { MAX_REVIEW_LENGTH } from './profile';

export const commands = [
  new SlashCommandBuilder()
    .setName('알람설정')
    .setDescription('지정한 시각에 선생님을 불러드리는 알람을 만들어요.')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) =>
      o
        .setName('시각')
        .setDescription('예: 14:30 또는 2026-12-25 09:00')
        .setRequired(true),
    )
    .addStringOption((o) =>
      o
        .setName('메시지')
        .setDescription('알람 시각에 보낼 메시지예요.')
        .setMaxLength(200)
        .setRequired(true),
    )
    .addBooleanOption((o) =>
      o.setName('매일반복').setDescription('true면 매일 같은 시각에 반복해요.'),
    ),

  new SlashCommandBuilder()
    .setName('알람목록')
    .setDescription('선생님이 만든 알람 목록을 보여드려요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('알람삭제')
    .setDescription('선생님이 만든 알람을 지워요.')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) =>
      o
        .setName('알람')
        .setDescription('지울 알람 (목록에서 골라 주세요)')
        .setAutocomplete(true)
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('핑')
    .setDescription('아로나의 응답 속도를 확인해요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('숙제')
    .setDescription('내 숙제 체크리스트를 띄워요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('숙제생성')
    .setDescription('숙제 체크리스트를 만들어요. (한 줄에 하나씩 항목 입력)')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('숙제수정')
    .setDescription('만든 숙제 체크리스트의 항목을 추가, 삭제, 변경해요.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('추가')
        .setDescription('항목을 추가해요.')
        .addStringOption((o) =>
          o.setName('항목').setDescription('추가할 숙제').setMaxLength(MAX_ITEM_LENGTH).setRequired(true),
        )
        .addIntegerOption((o) =>
          o.setName('위치').setDescription('몇 번에 넣을까요? (비우면 맨 끝)').setMinValue(1).setMaxValue(MAX_ITEMS),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('삭제')
        .setDescription('항목을 지워요.')
        .addIntegerOption((o) =>
          o.setName('번호').setDescription('지울 항목 (목록에서 골라 주세요)').setAutocomplete(true).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('변경')
        .setDescription('항목의 내용을 바꿔요.')
        .addIntegerOption((o) =>
          o.setName('번호').setDescription('바꿀 항목 (목록에서 골라 주세요)').setAutocomplete(true).setRequired(true),
        )
        .addStringOption((o) =>
          o.setName('내용').setDescription('새 내용').setMaxLength(MAX_ITEM_LENGTH).setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('레벨')
    .setDescription('선생님의 레벨과 포인트를 보여드려요. (채팅 1번 / 음성 1분 = 1포인트)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 레벨을 볼 때 골라 주세요.')),

  new SlashCommandBuilder()
    .setName('레벨알림')
    .setDescription('내 레벨업 안내를 켜거나 꺼요. (꺼도 크레딧은 받아요)')
    .setContexts(InteractionContextType.Guild)
    .addBooleanOption((o) => o.setName('켜기').setDescription('true 면 켜고, false 면 꺼요.').setRequired(true)),

  new SlashCommandBuilder()
    .setName('레벨채널')
    .setDescription('레벨업 안내를 보낼 채널을 고정해요. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) =>
      o.setName('채널아이디').setDescription("채널 ID (고정을 풀려면 '해제' 입력)").setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('상점구매')
    .setDescription('크레딧으로 살 수 있는 아이템을 보여드리고, 골라서 살 수 있어요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('상점내역')
    .setDescription('내 크레딧, 사용 중인 패스, 최근 구매 내역을 보여드려요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('상점설정')
    .setDescription('상점 설정을 보거나 바꿔요. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((o) => o.setName('관리자역할').setDescription('관리자 패스로 잠시 줄 역할'))
    .addUserOption((o) => o.setName('료').setDescription('료 소환권으로 부를 선생님')),

  new SlashCommandBuilder()
    .setName('크레딧')
    .setDescription('보유한 크레딧을 보여드려요. (레벨이 오를 때마다 받아요)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 크레딧을 볼 때 골라 주세요.')),

  new SlashCommandBuilder()
    .setName('레벨초기화')
    .setDescription('레벨을 초기화해요. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    // 관리자에게만 명령어가 보여요. (서버 설정 > 연동에서 바꿀 수 있어요)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('유저')
        .setDescription('특정 선생님의 레벨을 초기화해요.')
        .addUserOption((o) => o.setName('선생님').setDescription('초기화할 선생님').setRequired(true)),
    )
    .addSubcommand((s) => s.setName('전체').setDescription('이 서버의 모든 선생님의 레벨을 초기화해요.')),

  new SlashCommandBuilder()
    .setName('프로필')
    .setDescription('선생님의 프로필과 받은 후기를 보여드려요.')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 프로필을 볼 때 골라 주세요.')),

  new SlashCommandBuilder()
    .setName('후기')
    .setDescription('다른 선생님에게 후기를 남겨요. (한 사람에게 하나, 다시 쓰면 고쳐져요)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('후기를 남길 선생님').setRequired(true))
    .addStringOption((o) =>
      o.setName('내용').setDescription(`후기 내용 (${MAX_REVIEW_LENGTH}자까지)`).setMaxLength(MAX_REVIEW_LENGTH).setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('후기삭제')
    .setDescription('내가 남긴 후기를 지워요. (메시지 관리 권한이 있으면 다른 사람의 후기도)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('후기를 받은 선생님').setRequired(true))
    .addUserOption((o) => o.setName('작성자').setDescription('(관리자) 다른 사람이 쓴 후기를 지울 때만 골라 주세요.')),

  new SlashCommandBuilder()
    .setName('입퇴장채널')
    .setDescription('사람이 들어오고 나갈 때 @everyone 과 프로필을 올릴 채널을 정해요. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) =>
      o.setName('채널아이디').setDescription("채널 ID (그만 올리려면 '해제' 입력)").setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('접속시간채널')
    .setDescription('매일 00시에 전날 접속 시간(온라인·방해금지)을 올릴 채널을 정해요. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) =>
      o.setName('채널아이디').setDescription("채널 ID (그만 올리려면 '해제' 입력)").setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('차단')
    .setDescription('서버에 없는 사람도 유저 ID 로 미리 차단해요. (차단 권한 필요)')
    .setContexts(InteractionContextType.Guild)
    // "멤버 차단하기" 권한이 있는 사람에게만 명령어가 보여요.
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption((o) =>
      o.setName('아이디').setDescription('차단할 유저 ID (17~20자리 숫자)').setRequired(true),
    )
    .addStringOption((o) => o.setName('사유').setDescription('차단 사유').setMaxLength(400))
    .addIntegerOption((o) =>
      o.setName('메시지삭제').setDescription('최근 며칠간의 메시지를 지울까요? (0~7일, 기본 0)').setMinValue(0).setMaxValue(7),
    ),

  new SlashCommandBuilder()
    .setName('순위')
    .setDescription('이 서버의 레벨 순위 TOP 10을 보여드려요.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('어록')
    .setDescription('저장된 어록을 띄워요. (어록을 안 고르면 무작위)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('이 선생님의 어록만 볼 때 골라 주세요.'))
    .addStringOption((o) =>
      o.setName('어록').setDescription('띄울 어록 (목록에서 골라 주세요)').setAutocomplete(true),
    ),

  // 메시지 우클릭 > 앱 > 어록 저장
  new ContextMenuCommandBuilder()
    .setName(SAVE_MENU_NAME)
    .setType(ApplicationCommandType.Message)
    .setContexts(InteractionContextType.Guild),
].map((c) => c.toJSON());
