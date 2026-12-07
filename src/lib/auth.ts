import type { User } from '@supabase/supabase-js';
import { supabase, saveActiveUser, saveLocalProfile } from '@/lib/storage';
import { UserProfile } from '@/types/database';

export const ADMIN_EMAIL = 'ray0412@kakao.com';

const PROFILE_SELECT_COLUMNS = 'id, name, created_at, avatar_url, email, role';

export interface AuthSessionState {
  isAuthenticated: boolean;
  isAdmin: boolean;
  user: {
    id: string;
    name: string;
    email?: string | null;
    avatarUrl?: string | null;
    role?: UserProfile['role'];
  } | null;
}

/**
 * 서버 Security Definer RPC `is_admin` 기반 관리자 권한 단일 조회 (fail-closed)
 */
export async function checkServerAdminStatus(hasVerifiedSession: boolean = false): Promise<boolean> {
  const client = supabase;
  if (!client) return false;

  try {
    if (!hasVerifiedSession) {
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (sessionErr || !sessionData.session?.user) {
        return false;
      }
    }

    const { data: rpcResult, error: rpcErr } = await client.rpc('is_admin');
    if (rpcErr) {
      console.warn('서버 관리자 권한(is_admin) 확인 실패:', rpcErr.message);
      return false;
    }

    return rpcResult === true;
  } catch (err: unknown) {
    console.warn('서버 관리자 권한 확인 예외:', err);
    return false;
  }
}

/**
 * 카카오 OAuth 로그인 실행 (Supabase Auth 연동 - email 제외, 닉네임 및 프로필 이미지만 요청)
 */
export async function signInWithKakao(): Promise<void> {
  if (!supabase) {
    throw new Error('Supabase 클라이언트가 설정되지 않았습니다.');
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'kakao',
    options: {
      redirectTo: `${origin}/auth/callback`,
      scopes: 'profile_nickname', // 프로필 사진 강제 제외, 닉네임 위주로만 요청
      queryParams: {
        scope: 'profile_nickname', // 쿼리 파라미터로도 scope 지정
      },
    },
  });

  if (error) {
    console.error('카카오 로그인 에러:', error);
    throw error;
  }
}

/**
 * 카카오 로그아웃 (Supabase 세션 종료 확인 후에만 활성 사용자 초기화, 실패 시 오류 전파)
 */
export async function signOutKakao(): Promise<void> {
  if (supabase) {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('카카오 로그아웃 에러:', error);
      throw new Error(error.message || '로그아웃에 실패했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }

  // 세션 종료가 확인된 경우에만 게스트로 전환 및 ACTIVE_USER_ID_KEY 정리
  saveActiveUser('게스트');
}

/**
 * 현재 인증 세션 조회
 */
export async function getCurrentAuthUser(): Promise<User | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.user) return null;
    return data.session.user;
  } catch {
    return null;
  }
}

/**
 * 서버/DB 연동 기반 관리자 권한 완전 검증
 * 세션 검증 -> PostgreSQL Security Definer RPC is_admin() 단일 판정
 */
export async function verifyAdminAccess(): Promise<{
  isAuthenticated: boolean;
  isAdmin: boolean;
  user: User | null;
  profile: UserProfile | null;
  error?: string;
}> {
  const client = supabase;
  if (!client) {
    return {
      isAuthenticated: false,
      isAdmin: false,
      user: null,
      profile: null,
      error: 'Supabase 클라이언트가 초기화되지 않았습니다.',
    };
  }

  try {
    const { data: sessionData, error: sessionErr } = await client.auth.getSession();
    if (sessionErr || !sessionData.session?.user) {
      return {
        isAuthenticated: false,
        isAdmin: false,
        user: null,
        profile: null,
        ...(sessionErr ? { error: sessionErr.message } : {}),
      };
    }

    const authUser = sessionData.session.user;

    const [{ data: profileData }, { data: rpcResult, error: rpcErr }] = await Promise.all([
      client.from('profiles').select(PROFILE_SELECT_COLUMNS).eq('id', authUser.id).maybeSingle(),
      client.rpc('is_admin'),
    ]);

    let adminFlag = false;
    let verificationError: string | undefined;

    if (rpcErr || typeof rpcResult !== 'boolean') {
      verificationError = rpcErr?.message || '관리자 권한 검증 응답을 확인할 수 없습니다.';
      console.warn('RPC is_admin 검증 실패 (fail-closed):', verificationError);
    } else {
      adminFlag = rpcResult === true;
    }

    const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
    const fallbackName =
      (typeof meta.name === 'string' && meta.name.trim()) ||
      (typeof meta.nickname === 'string' && meta.nickname.trim()) ||
      '카카오 사용자';
    const fallbackAvatar =
      typeof meta.avatar_url === 'string'
        ? meta.avatar_url
        : typeof meta.picture === 'string'
        ? meta.picture
        : null;

    const currentProfile: UserProfile = (profileData as UserProfile | null) || {
      id: authUser.id,
      name: fallbackName,
      email: authUser.email ?? null,
      role: adminFlag ? 'admin' : 'user',
      avatar_url: fallbackAvatar,
      created_at: authUser.created_at || new Date().toISOString(),
    };

    return {
      isAuthenticated: true,
      isAdmin: adminFlag,
      user: authUser,
      profile: currentProfile,
      ...(verificationError ? { error: verificationError } : {}),
    };
  } catch (err: unknown) {
    console.error('관리자 권한 검증 중 예외 발생:', err);
    return {
      isAuthenticated: false,
      isAdmin: false,
      user: null,
      profile: null,
      error: err instanceof Error ? err.message : '관리자 권한 검증 중 오류가 발생했습니다.',
    };
  }
}

/**
 * 카카오 로그인 완료 후 profiles 테이블과 프로필 동기화
 * - 활성 사용자(localStorage) 쓰기를 수행하지 않아 로그아웃 경합을 원천 차단
 * - profiles SELECT가 본인/관리자 전용이므로 타인 행 조회 없이 23505(이름 중복)를 안전 재시도로 처리
 * - profiles.role은 클라이언트에서 쓰지 않고 DB 기본값('user') 및 서버 권한만 사용
 */
export async function syncKakaoUserProfile(user: User): Promise<UserProfile> {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawName =
    (typeof meta.name === 'string' && meta.name) ||
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.preferred_username === 'string' && meta.preferred_username) ||
    (typeof meta.nickname === 'string' && meta.nickname) ||
    (user.email ? user.email.split('@')[0] : '카카오 사용자');

  const cleanName = String(rawName).trim() || '카카오 사용자';
  const avatarUrl =
    typeof meta.avatar_url === 'string'
      ? meta.avatar_url
      : typeof meta.picture === 'string'
      ? meta.picture
      : null;
  const verifiedEmail =
    typeof user.email === 'string' && user.email.trim() ? user.email.trim() : null;

  const client = supabase;
  if (!client) {
    throw new Error('Supabase 클라이언트가 설정되지 않아 프로필을 동기화할 수 없습니다.');
  }

  // 1. 본인 user.id 기준으로 기존 profiles 조회
  const { data: existingById, error: existingByIdError } = await client
    .from('profiles')
    .select(PROFILE_SELECT_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();

  if (existingByIdError) {
    throw new Error(`프로필 조회에 실패했습니다: ${existingByIdError.message}`);
  }

  if (existingById) {
    const existingProfile = existingById as UserProfile;
    const targetEmail = verifiedEmail ?? existingProfile.email ?? null;

    // 변경사항 있을 경우에만 프로필 표시 정보 동기화 (role 컬럼 제외)
    if (existingProfile.avatar_url !== avatarUrl || existingProfile.email !== targetEmail) {
      const { error: updateErr } = await client
        .from('profiles')
        .update({
          avatar_url: avatarUrl,
          email: targetEmail,
        })
        .eq('id', user.id);

      if (updateErr) {
        console.warn('Kakao profile update error:', updateErr.message);
      }
    }

    const synced: UserProfile = {
      ...existingProfile,
      avatar_url: avatarUrl,
      email: targetEmail,
    };

    saveLocalProfile(synced);
    return synced;
  }

  // 2. 신규 프로필 생성 (role 미전달 -> DB 기본값 'user' 적용, 동명 23505 발생 시 안전 재시도)
  const attemptInsert = async (candidateName: string) =>
    client
      .from('profiles')
      .insert([
        {
          id: user.id,
          name: candidateName,
          avatar_url: avatarUrl,
          email: verifiedEmail,
        },
      ])
      .select()
      .single();

  let { data: newProfile, error } = await attemptInsert(cleanName);

  if (error?.code === '23505') {
    const { data: raceProfile, error: raceError } = await client
      .from('profiles')
      .select(PROFILE_SELECT_COLUMNS)
      .eq('id', user.id)
      .maybeSingle();

    if (raceError) {
      throw new Error(`프로필 재조회에 실패했습니다: ${raceError.message}`);
    }

    if (raceProfile) {
      const existingRaceProfile = raceProfile as UserProfile;
      saveLocalProfile(existingRaceProfile);
      return existingRaceProfile;
    }

    const retryCandidates = [
      `${cleanName}_${user.id.substring(0, 4)}`,
      `${cleanName}_${user.id.substring(0, 8)}`,
      `${cleanName}_${user.id.substring(0, 12)}`,
    ];

    for (const candidate of retryCandidates) {
      ({ data: newProfile, error } = await attemptInsert(candidate));
      if (!error || error.code !== '23505') {
        break;
      }
    }
  }

  if (error || !newProfile) {
    throw new Error(
      error?.message
        ? `프로필 생성에 실패했습니다: ${error.message}`
        : '사용자 프로필 생성에 실패했습니다.'
    );
  }

  const created = newProfile as UserProfile;
  saveLocalProfile(created);
  return created;
}
