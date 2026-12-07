import { createClient } from '@supabase/supabase-js';
import { OutfitLog, NewOutfitLogInput, UserProfile, TemperatureEvaluation, NewTemperatureEvaluationInput } from '@/types/database';
import { migrateOutfitLog } from '@/lib/dataMigration';

export interface StorageMutationMeta {
  error?: string;
  failedTables?: string[];
  targetId?: string;
  partialSuccess?: boolean;
  syncWarning?: string;
  recordId?: string;
}

type SyncTargetTable = 'outfit_logs' | 'temperature_evaluations';

const DB_PAGE_SIZE = 500;
const DB_MAX_PAGES = 50;

interface PaginatedFetchResult<T> {
  data: T[];
  complete: boolean;
  error?: string;
}

async function fetchPaginatedRows<T extends { id?: string }>(
  fetchPage: (
    from: number,
    to: number
  ) => Promise<{ data: T[] | null; error: { message: string } | null }>
): Promise<PaginatedFetchResult<T>> {
  const collected: T[] = [];
  const seenIds = new Set<string>();

  for (let page = 0; page < DB_MAX_PAGES; page++) {
    const from = page * DB_PAGE_SIZE;
    const to = from + DB_PAGE_SIZE - 1;
    const { data, error } = await fetchPage(from, to);

    if (error) {
      return {
        data: collected,
        complete: false,
        error: error.message,
      };
    }

    const batch = data ?? [];
    for (const row of batch) {
      if (!row.id || !seenIds.has(row.id)) {
        if (row.id) seenIds.add(row.id);
        collected.push(row);
      }
    }

    if (batch.length < DB_PAGE_SIZE) {
      return {
        data: collected,
        complete: true,
      };
    }
  }

  return {
    data: collected,
    complete: false,
  };
}

function isRemoteCachedLog(log: Pick<OutfitLog, 'id'>): boolean {
  return Boolean(log.id && isUuid(log.id));
}

function pruneStaleRemoteLocalLogs(
  targetNames: string[],
  validRemoteIds: Set<string>
): void {
  if (typeof window === 'undefined' || targetNames.length === 0) return;
  try {
    const raw = localStorage.getItem(LOCAL_LOGS_KEY);
    if (!raw) return;
    const logs: OutfitLog[] = JSON.parse(raw);
    if (!Array.isArray(logs)) return;

    let pruned = false;
    const nextLogs = logs.filter((l) => {
      const inTargetScope = Boolean(l.user_name && targetNames.includes(l.user_name));
      if (inTargetScope && isRemoteCachedLog(l) && !validRemoteIds.has(l.id)) {
        pruned = true;
        return false;
      }
      return true;
    });

    if (pruned) {
      const serialized = JSON.stringify(nextLogs);
      localStorage.setItem(LOCAL_LOGS_KEY, serialized);
      cachedLocalLogsRaw = serialized;
      cachedLocalLogsParsed = nextLogs.map((l) => migrateOutfitLog(l));
    }
  } catch (e) {
    console.warn('pruneStaleRemoteLocalLogs error:', e);
  }
}

type OutfitLogUpdatePayload = Partial<
  Pick<
    OutfitLog,
    | 'target_temp'
    | 'apparent_temp'
    | 'score'
    | 'condition'
    | 'memo'
    | 'selected_outer'
    | 'selected_top'
    | 'selected_bottom'
    | 'selected_items'
    | 'total_insulation_score'
    | 'gender'
  >
>;

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

const LOCAL_LOGS_KEY = 'weather_outfit_logs_v3';
const LOCAL_PROFILES_KEY = 'weather_outfit_profiles_v1';
const ACTIVE_USER_KEY = 'weather_outfit_active_user';
const ACTIVE_USER_ID_KEY = 'weather_outfit_active_user_id';

const OUTFIT_LOG_SELECT_COLUMNS =
  'id, created_at, user_name, location_name, target_temp, apparent_temp, time_slot, selected_outer, selected_top, selected_bottom, selected_items, score, condition, memo, gender, total_insulation_score';

const TEMP_EVAL_SELECT_COLUMNS =
  'id, created_at, user_id, user_name, location_name, target_temp, apparent_temp, time_slot, selected_outer, selected_top, selected_bottom, selected_items, score, condition, memo, gender, total_insulation_score';

let cachedLocalLogsRaw: string | null = null;
let cachedLocalLogsParsed: OutfitLog[] | null = null;

function invalidateLocalLogsCache(): void {
  cachedLocalLogsRaw = null;
  cachedLocalLogsParsed = null;
}

const defaultSupabaseUrl = 'https://fnrbqceinbksdfasdqvp.supabase.co';
const defaultSupabaseAnonKey =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZucmJxY2VpbmJrc2RmYXNkcXZwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMxNDAzNDAsImV4cCI6MjEwODcxNjM0MH0.3e78J3L7GTK-ACSkoYj6NYYnJ0xmYH5O-gUPob2nXZM';

const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const rawKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// 이전 미활성화 프로젝트(pcrtjucvkxnpfzhkluje) 또는 누락 시 카카오 설정이 활성화된 현재 Supabase 프로젝트로 안전 보정
const supabaseUrl =
  !rawUrl || rawUrl.includes('pcrtjucvkxnpfzhkluje') || rawUrl.includes('dummy')
    ? defaultSupabaseUrl
    : rawUrl;

const supabaseAnonKey =
  !rawKey || rawKey.includes('dummy') || (rawUrl && rawUrl.includes('pcrtjucvkxnpfzhkluje'))
    ? defaultSupabaseAnonKey
    : rawKey;

const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    supabaseUrl.startsWith('https://')
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

/**
 * 기본 시드 사용자 목록
 */
const DEFAULT_SEED_PROFILES: UserProfile[] = [
  {
    id: 'user-default-1',
    name: '기본 사용자',
    created_at: new Date().toISOString(),
  },
];

/**
 * 초기 모의 복장 데이터 (Seed Data)
 */
const DEFAULT_SEED_LOGS: OutfitLog[] = [
  {
    id: 'seed-1',
    created_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    user_name: '기본 사용자',
    location_name: '서울특별시, 대한민국',
    target_temp: 15,
    apparent_temp: 14,
    time_slot: '13:00',
    selected_outer: '트렌치/야상/자켓',
    selected_top: ['맨투맨/후드/니트'],
    selected_bottom: ['기본 긴바지'],
    selected_items: [],
    score: 0,
    condition: '정상',
    memo: '낮 햇살 아래서 걷기에 체감이 딱 맞고 아주 쾌적했음!',
  },
  {
    id: 'seed-2',
    created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    user_name: '기본 사용자',
    location_name: '서울특별시, 대한민국',
    target_temp: 14,
    apparent_temp: 12,
    time_slot: '08:00',
    selected_outer: '없음',
    selected_top: ['맨투맨/후드/니트'],
    selected_bottom: ['기본 긴바지'],
    selected_items: [],
    score: -4,
    condition: '피곤',
    memo: '아침 바람 부는데 겉옷 없이 나갔다가 4도 이상 춥게 느껴짐 ㅠㅠ',
  },
  {
    id: 'seed-3',
    created_at: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    user_name: '기본 사용자',
    location_name: '서울특별시, 대한민국',
    target_temp: 16,
    apparent_temp: 17,
    time_slot: '13:00',
    selected_outer: '겨울 코트',
    selected_top: ['두꺼운 니트/기모 폴라'],
    selected_bottom: ['기본 긴바지'],
    selected_items: ['비니/장갑/귀마개'],
    score: 4,
    condition: '활동량많음',
    memo: '지하철 타고 이동하는데 체감이 4도 이상 더워서 코트 벗고 다님',
  },
  {
    id: 'seed-4',
    created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
    user_name: '기본 사용자',
    location_name: '서울특별시, 대한민국',
    target_temp: 11,
    apparent_temp: 9,
    time_slot: '19:00',
    selected_outer: '트렌치/야상/자켓',
    selected_top: ['목폴라/두꺼운 셔츠'],
    selected_bottom: ['기모 바지'],
    selected_items: ['스타킹'],
    score: 0,
    condition: '정상',
    memo: '퇴근길 찬바람 막아줘서 체감 편차 없이 딱 좋았음',
  },
  {
    id: 'seed-5',
    created_at: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(),
    user_name: '기본 사용자',
    location_name: '서울특별시, 대한민국',
    target_temp: 10,
    apparent_temp: 8,
    time_slot: '08:00',
    selected_outer: '얇은 가디건',
    selected_top: ['얇은 셔츠'],
    selected_bottom: ['기본 긴바지'],
    selected_items: [],
    score: -5,
    condition: '감기',
    memo: '감기 기운 있었는데 가디건만 입어서 5도 이상 극심한 오한 듬',
  },
];

// ========================
// 프로필 관리 (Profiles)
// ========================

export function getLocalProfiles(): UserProfile[] {
  if (typeof window === 'undefined') return DEFAULT_SEED_PROFILES;
  try {
    const raw = localStorage.getItem(LOCAL_PROFILES_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(DEFAULT_SEED_PROFILES));
      return DEFAULT_SEED_PROFILES;
    }
    return JSON.parse(raw);
  } catch {
    return DEFAULT_SEED_PROFILES;
  }
}

export function saveLocalProfile(profile: UserProfile): void {
  if (typeof window === 'undefined') return;
  try {
    const profiles = getLocalProfiles();
    if (!profiles.some((p) => p.name === profile.name)) {
      const updated = [...profiles, profile];
      localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Failed to save profile to localStorage:', e);
  }
}

function matchesLocalProfileLog(
  log: OutfitLog,
  targetProfileId: string,
  targetUserName: string
): boolean {
  if (log.user_id) {
    return log.user_id === targetProfileId;
  }
  return log.user_name === targetUserName;
}

function updateLocalProfileName(id: string, oldName: string, newName: string) {
  if (typeof window === 'undefined') return;
  try {
    const profiles = getLocalProfiles().map((p) =>
      (p.id ? p.id === id : p.name === oldName) ? { ...p, name: newName } : p
    );
    localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(profiles));

    const currentActive = getSavedActiveUser();
    const existingId = getSavedActiveUserId();
    if (existingId ? existingId === id : currentActive === oldName) {
      saveActiveUser(existingId ? { id: existingId, name: newName } : newName);
    }

    const rawLogs = localStorage.getItem(LOCAL_LOGS_KEY);
    if (rawLogs) {
      const logs: OutfitLog[] = JSON.parse(rawLogs);
      const updatedLogs = logs.map((log) =>
        matchesLocalProfileLog(log, id, oldName) ? { ...log, user_name: newName } : log
      );
      localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(updatedLogs));
      invalidateLocalLogsCache();
    }
  } catch (e) {
    console.warn('Failed to update local profile name:', e);
  }
}

function deleteLocalProfile(id: string, name: string) {
  if (typeof window === 'undefined') return;
  try {
    const profiles = getLocalProfiles().filter((p) =>
      p.id ? p.id !== id : p.name !== name
    );
    localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(profiles));

    const rawLogs = localStorage.getItem(LOCAL_LOGS_KEY);
    if (rawLogs) {
      const logs: OutfitLog[] = JSON.parse(rawLogs);
      const filtered = logs.filter((log) => !matchesLocalProfileLog(log, id, name));
      localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(filtered));
      invalidateLocalLogsCache();
    }
  } catch (e) {
    console.warn('Failed to delete local profile:', e);
  }
}

/**
 * 모든 브라우저 및 기기 간 실시간 사용자 목록 동기화
 * (Supabase DB를 최우선 조회하며, 응답 시 LocalStorage에도 동기화)
 */
export async function fetchProfiles(): Promise<UserProfile[]> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: true });

      if (!error && data) {
        if (data.length === 0) {
          return getLocalProfiles();
        }
        if (typeof window !== 'undefined') {
          localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(data));
        }
        return data as UserProfile[];
      }
      if (error) {
        console.error('Supabase fetch profiles error:', error);
      }
    } catch (e) {
      console.warn('Supabase fetch profiles failed, using LocalStorage:', e);
    }
  }
  return getLocalProfiles();
}

/**
 * 신규 사용자 프로필 생성 (관리자 전용, Supabase DB INSERT 최우선)
 */
export async function createProfile(name: string): Promise<UserProfile> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('사용자 이름을 입력해주세요.');
  }

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .insert([{ name: trimmed }])
        .select()
        .single();

      if (!error && data) {
        saveLocalProfile(data as UserProfile);
        return data as UserProfile;
      }
      if (error) {
        console.error('Supabase insert profile error:', error.message);
        throw new Error(
          error.code === '23505'
            ? '이미 존재하는 사용자 이름입니다.'
            : error.code === '42501'
            ? '프로필 생성은 관리자 계정에서만 가능합니다.'
            : `사용자 생성 실패: ${error.message}`
        );
      }
    } catch (e: unknown) {
      console.warn('Supabase insert profile error:', e);
      throw e;
    }
  }

  const newProfile: UserProfile = {
    id: `user-${Date.now()}`,
    name: trimmed,
    created_at: new Date().toISOString(),
  };
  saveLocalProfile(newProfile);
  return newProfile;
}

/**
 * 사용자 이름 변경 (관리자 전용 단일 트랜잭션 RPC로 profiles · outfit_logs · temperature_evaluations 동기화)
 */
export async function updateProfile(
  id: string,
  oldName: string,
  newName: string
): Promise<UserProfile> {
  const trimmed = newName.trim();
  if (!trimmed) {
    throw new Error('변경할 사용자 이름을 입력해주세요.');
  }

  const client = supabase;
  if (client && isUuid(id)) {
    try {
      const { data, error } = await client.rpc('admin_rename_profile_with_logs', {
        target_profile_id: id,
        new_name: trimmed,
      });

      if (error) {
        console.error('Supabase admin_rename_profile_with_logs error:', error);
        throw new Error(
          error.code === 'PGRST202'
            ? '프로필 수정 DB 마이그레이션이 적용되지 않아 변경을 중단했습니다.'
            : error.code === '23505'
            ? '이미 존재하는 사용자 이름입니다.'
            : error.code === '42501'
            ? '프로필 이름 변경은 관리자 권한이 필요합니다.'
            : error.code === 'P0002'
            ? '수정할 사용자 프로필을 찾을 수 없습니다.'
            : `사용자 이름 변경 실패: ${error.message}`
        );
      }

      const updatedProfile = Array.isArray(data)
        ? (data[0] as UserProfile | undefined)
        : (data as UserProfile | null);

      if (!updatedProfile || !updatedProfile.id) {
        throw new Error('사용자 이름 변경 결과를 확인할 수 없습니다.');
      }

      updateLocalProfileName(id, oldName, trimmed);
      return updatedProfile;
    } catch (e: unknown) {
      console.warn('Supabase update profile error:', e);
      throw e;
    }
  }

  updateLocalProfileName(id, oldName, trimmed);
  return {
    id,
    name: trimmed,
    created_at: new Date().toISOString(),
  };
}

/**
 * 사용자 프로필 삭제 (관리자 전용 단일 트랜잭션 RPC만 사용, 비트랜잭션 폴백 제거)
 */
export async function deleteProfile(id: string, name: string): Promise<void> {
  const client = supabase;
  if (client && isUuid(id)) {
    try {
      const { error: rpcError } = await client.rpc('admin_delete_profile_with_logs', {
        target_profile_id: id,
      });

      if (rpcError) {
        console.error('Supabase admin_delete_profile_with_logs error:', rpcError);
        throw new Error(
          rpcError.code === 'PGRST202'
            ? '프로필 삭제 DB 마이그레이션이 적용되지 않아 삭제를 중단했습니다.'
            : rpcError.code === '42501'
            ? '프로필 삭제는 관리자 권한이 필요합니다.'
            : rpcError.code === 'P0002'
            ? '삭제할 사용자 프로필을 찾을 수 없습니다.'
            : `사용자 삭제 실패: ${rpcError.message}`
        );
      }
    } catch (e: unknown) {
      console.warn('Supabase delete profile error:', e);
      throw e;
    }
  }

  deleteLocalProfile(id, name);
}

export function getSavedActiveUserId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(ACTIVE_USER_ID_KEY);
  } catch {
    return null;
  }
}

export function getSavedActiveUser(): string {
  if (typeof window === 'undefined') return '기본 사용자';
  try {
    return localStorage.getItem(ACTIVE_USER_KEY) || '기본 사용자';
  } catch {
    return '기본 사용자';
  }
}

export function saveActiveUser(user: { id?: string; name: string } | string): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof user === 'string') {
      localStorage.setItem(ACTIVE_USER_KEY, user);
      localStorage.removeItem(ACTIVE_USER_ID_KEY);
    } else {
      localStorage.setItem(ACTIVE_USER_KEY, user.name);
      const isGuestName = user.name === '게스트' || user.name === '기본 사용자';
      if (user.id && !isGuestName) {
        localStorage.setItem(ACTIVE_USER_ID_KEY, user.id);
      } else {
        localStorage.removeItem(ACTIVE_USER_ID_KEY);
      }
    }
  } catch (e) {
    console.warn('Failed to save active user:', e);
  }
}

// ========================
// 복장 로그 관리 (Outfit Logs)
// ========================

function getLocalLogs(): OutfitLog[] {
  if (typeof window === 'undefined') return DEFAULT_SEED_LOGS;
  try {
    const raw = localStorage.getItem(LOCAL_LOGS_KEY);
    if (!raw) {
      const serialized = JSON.stringify(DEFAULT_SEED_LOGS);
      localStorage.setItem(LOCAL_LOGS_KEY, serialized);
      cachedLocalLogsRaw = serialized;
      cachedLocalLogsParsed = DEFAULT_SEED_LOGS;
      return DEFAULT_SEED_LOGS;
    }
    if (cachedLocalLogsRaw === raw && cachedLocalLogsParsed) {
      return cachedLocalLogsParsed;
    }
    const parsed: OutfitLog[] = JSON.parse(raw);
    const migrated = parsed.map((l) => migrateOutfitLog(l));
    cachedLocalLogsRaw = raw;
    cachedLocalLogsParsed = migrated;
    return migrated;
  } catch {
    return DEFAULT_SEED_LOGS;
  }
}

function saveLocalLog(newLog: OutfitLog): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const existing = getLocalLogs().filter((l) => !newLog.id || l.id !== newLog.id);
    const updated = [newLog, ...existing];
    const serialized = JSON.stringify(updated);
    localStorage.setItem(LOCAL_LOGS_KEY, serialized);
    cachedLocalLogsRaw = serialized;
    cachedLocalLogsParsed = updated.map((l) => migrateOutfitLog(l));
    return true;
  } catch (e) {
    console.error('Failed to save log to localStorage:', e);
    return false;
  }
}

function hasLocalLogById(id: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(LOCAL_LOGS_KEY);
    if (!raw) {
      return DEFAULT_SEED_LOGS.some((l) => l.id === id);
    }
    const logs: OutfitLog[] = JSON.parse(raw);
    return Array.isArray(logs) && logs.some((l) => l.id === id);
  } catch {
    return false;
  }
}

export function removeLocalLog(id: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(LOCAL_LOGS_KEY);
    const logs: OutfitLog[] = raw ? JSON.parse(raw) : DEFAULT_SEED_LOGS;
    const filtered = logs.filter((l) => l.id !== id);
    localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(filtered));
    invalidateLocalLogsCache();
    return true;
  } catch (e) {
    console.warn('removeLocalLog error:', e);
    return false;
  }
}

/**
 * 모든 복장 로그 가져오기 (특정 사용자 필터링 및 커뮤니티 로그 병합 지원)
 * - includeCommunityLogs가 false이면 본인(또는 게스트)의 기록만 조회
 * - includeCommunityLogs가 true이면 본인(또는 게스트) 전체 기록과 커뮤니티 최신 500건을 병렬 조회해 중복 제거 병합
 */
export async function fetchAllOutfitLogs(
  userName?: string,
  userId?: string,
  includeCommunityLogs: boolean = false
): Promise<OutfitLog[]> {
  const isExplicitGuestName = userName === '게스트' || userName === '기본 사용자';
  const activeUserId = isExplicitGuestName
    ? undefined
    : userId || getSavedActiveUserId() || undefined;
  const isGuest = !activeUserId || isExplicitGuestName || !userName;
  const targetNames = isGuest
    ? ['게스트', '기본 사용자']
    : userName === '레이' || userName === 'Ray'
    ? ['레이', 'Ray']
    : userName
    ? [userName]
    : [];
  const localLogs = getLocalLogs();
  let dbLogs: OutfitLog[] = [];
  let personalQueryComplete = false;
  const personalDbIds = new Set<string>();

  // 1. Supabase DB 조회 (커뮤니티 포함 시에도 본인 전체 기록을 페이지네이션으로 누락 없이 보장)
  const client = supabase;
  if (client) {
    try {
      const fetchPersonalLogs = () =>
        fetchPaginatedRows<OutfitLog>(async (from, to) => {
          let query = client.from('outfit_logs').select(OUTFIT_LOG_SELECT_COLUMNS);
          if (targetNames.length > 0) {
            query = query.in('user_name', targetNames);
          }
          const { data, error } = await query
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to);
          return {
            data: (data as OutfitLog[] | null) ?? null,
            error: error ? { message: error.message } : null,
          };
        });

      if (includeCommunityLogs) {
        const communityQuery = client
          .from('outfit_logs')
          .select(OUTFIT_LOG_SELECT_COLUMNS)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(500);

        const [personalRes, communityRes] = await Promise.all([
          fetchPersonalLogs(),
          communityQuery,
        ]);

        if (personalRes.error) {
          console.warn('Supabase fetch personal logs failed:', personalRes.error);
        } else if (personalRes.complete) {
          personalQueryComplete = true;
          for (const row of personalRes.data) {
            if (row.id) personalDbIds.add(row.id);
          }
        }

        if (communityRes.error) {
          console.warn('Supabase fetch community logs failed:', communityRes.error.message);
        }

        const mergedDb = [
          ...personalRes.data,
          ...((communityRes.data || []) as OutfitLog[]),
        ];
        const dbSeenIds = new Set<string>();
        for (const row of mergedDb) {
          if (!row.id || !dbSeenIds.has(row.id)) {
            if (row.id) dbSeenIds.add(row.id);
            dbLogs.push(migrateOutfitLog(row));
          }
        }
      } else {
        const personalRes = await fetchPersonalLogs();
        if (!personalRes.error) {
          dbLogs = personalRes.data.map((l) => migrateOutfitLog(l));
          if (personalRes.complete) {
            personalQueryComplete = true;
            for (const row of personalRes.data) {
              if (row.id) personalDbIds.add(row.id);
            }
          }
        } else {
          console.warn('Supabase fetch logs failed, using local only:', personalRes.error);
        }
      }
    } catch (e) {
      personalQueryComplete = false;
      console.warn('Supabase query error, using local fallback:', e);
    }
  }

  // 개인 전체 쿼리가 오류 없이 완전히 완료된 경우에만 targetNames 범위 내 삭제된 원격 복제본 UUID 정리
  if (personalQueryComplete && targetNames.length > 0) {
    pruneStaleRemoteLocalLogs(targetNames, personalDbIds);
  }

  const effectiveLocalLogs =
    personalQueryComplete && targetNames.length > 0
      ? localLogs.filter((l) => {
          const inTargetScope = Boolean(l.user_name && targetNames.includes(l.user_name));
          if (inTargetScope && isRemoteCachedLog(l) && !personalDbIds.has(l.id)) {
            return false;
          }
          return true;
        })
      : localLogs;

  // 2. 로컬스토리지 로그 필터링
  const filteredLocal = includeCommunityLogs
    ? effectiveLocalLogs
    : isGuest
    ? effectiveLocalLogs.filter(
        (l) => l.user_name === '게스트' || l.user_name === '기본 사용자' || !l.user_name
      )
    : effectiveLocalLogs.filter(
        (l) =>
          l.user_name === userName ||
          (userName === '레이' && l.user_name === 'Ray') ||
          (userName === 'Ray' && l.user_name === '레이')
      );

  // 3. DB 로그와 로컬 로그 통합 및 ID 기준 중복 제거
  const combined = [...dbLogs, ...filteredLocal];
  const seenIds = new Set<string>();
  const uniqueLogs: OutfitLog[] = [];

  for (const item of combined) {
    if (!item.id || !seenIds.has(item.id)) {
      if (item.id) seenIds.add(item.id);
      uniqueLogs.push(item);
    }
  }

  return uniqueLogs.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

/**
 * 지능형 리콜 과거 기록 쿼리 페이징 및 범위 검색 최적화
 * - SQL 레벨에서 target_temp 범위 필터링 및 LIMIT 5 적용
 * - 1단계(±2.5°C) 0건일 때만 2단계(±3.5°C)로 1회 확장 조회하는 2단계 폴백 쿼리
 * - 비로그인(게스트): LocalStorage 2단계 범위 검색 및 slice(0, 5) 메모리 제어
 */
export async function fetchRecallLogs(
  userName: string,
  targetTemp: number,
  userId?: string,
  limit: number = 5
): Promise<OutfitLog[]> {
  const activeUserId = userId || getSavedActiveUserId();
  const isGuest = !activeUserId || userName === '게스트' || userName === '기본 사용자';
  const targetNames = isGuest
    ? ['게스트', '기본 사용자']
    : userName === '레이' || userName === 'Ray'
    ? ['레이', 'Ray']
    : [userName];

  let dbLogs: OutfitLog[] = [];
  const dbIds = new Set<string>();
  let exhaustiveBand: 0 | 2.5 | 3.5 = 0;
  let usedNarrowBand = false;

  const client = supabase;
  if (client) {
    try {
      // 1단계: ±2.5°C 쿼리
      const { data, error } = await client
        .from('outfit_logs')
        .select(OUTFIT_LOG_SELECT_COLUMNS)
        .in('user_name', targetNames)
        .gte('target_temp', targetTemp - 2.5)
        .lte('target_temp', targetTemp + 2.5)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);

      if (!error && data && data.length > 0) {
        dbLogs = (data as OutfitLog[]).map((l) => migrateOutfitLog(l));
        for (const row of dbLogs) {
          if (row.id) dbIds.add(row.id);
        }
        usedNarrowBand = true;
        if (limit > 0 && data.length < limit) {
          exhaustiveBand = 2.5;
        }
      } else {
        if (!error && data && data.length === 0 && limit > 0) {
          exhaustiveBand = 2.5;
        }
        // 2단계 폴백: ±3.5°C 확장 쿼리
        const fallbackRes = await client
          .from('outfit_logs')
          .select(OUTFIT_LOG_SELECT_COLUMNS)
          .in('user_name', targetNames)
          .gte('target_temp', targetTemp - 3.5)
          .lte('target_temp', targetTemp + 3.5)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(limit);
        if (!fallbackRes.error && fallbackRes.data) {
          dbLogs = (fallbackRes.data as OutfitLog[]).map((l) => migrateOutfitLog(l));
          for (const row of dbLogs) {
            if (row.id) dbIds.add(row.id);
          }
          if (limit > 0 && fallbackRes.data.length < limit) {
            exhaustiveBand = 3.5;
          }
        }
      }
    } catch (e) {
      console.warn('Supabase fetchRecallLogs exception:', e);
    }
  }

  // 로컬스토리지 로그와 통합 (해당 기온 대역 전체가 조회된 경우 부재한 원격 복제본 UUID 부활 방지)
  const localLogs = getLocalLogs().filter((l) =>
    isGuest
      ? !l.user_name || l.user_name === '게스트' || l.user_name === '기본 사용자'
      : targetNames.includes(l.user_name)
  );

  const validLocalLogs = localLogs.filter((l) => {
    if (exhaustiveBand > 0) {
      const inBand =
        l.target_temp >= targetTemp - exhaustiveBand &&
        l.target_temp <= targetTemp + exhaustiveBand;
      const inTargetScope = Boolean(l.user_name && targetNames.includes(l.user_name));
      if (inBand && inTargetScope && isRemoteCachedLog(l) && !dbIds.has(l.id)) {
        return false;
      }
    }
    return true;
  });

  let localMatched = validLocalLogs.filter(
    (l) => l.target_temp >= targetTemp - 2.5 && l.target_temp <= targetTemp + 2.5
  );
  if (!usedNarrowBand && localMatched.length === 0) {
    localMatched = validLocalLogs.filter(
      (l) => l.target_temp >= targetTemp - 3.5 && l.target_temp <= targetTemp + 3.5
    );
  }

  const combined = [...dbLogs, ...localMatched];
  const seenIds = new Set<string>();
  const uniqueLogs: OutfitLog[] = [];
  for (const item of combined) {
    if (!item.id || !seenIds.has(item.id)) {
      if (item.id) seenIds.add(item.id);
      uniqueLogs.push(item);
    }
  }

  return uniqueLogs
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, limit);
}

/**
 * 새 복장 로그 저장
 * - 비로그인(게스트): Supabase API 일체 호출 금지, 100% 브라우저 LocalStorage에만 격리 저장
 * - 카카오 로그인: user_id 외래키 바인딩하여 본인 계정으로 Supabase DB INSERT
 */
export async function createOutfitLog(
  input: NewOutfitLogInput
): Promise<{
  success: boolean;
  savedLog: OutfitLog;
  isFallback: boolean;
} & StorageMutationMeta> {
  const isExplicitGuestName = input.user_name === '게스트' || input.user_name === '기본 사용자';
  const activeUserId = isExplicitGuestName
    ? undefined
    : input.user_id || getSavedActiveUserId() || undefined;
  const isGuest = !activeUserId || isExplicitGuestName;
  const effectiveUserName = isGuest ? '게스트' : (input.user_name || '게스트');
  const effectiveUserId = isGuest ? undefined : activeUserId;
  const normalizedOuter = input.selected_outer?.trim() ? input.selected_outer.trim() : '없음';

  const generatedId = `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const logToSave: OutfitLog = {
    ...input,
    selected_outer: normalizedOuter,
    user_name: effectiveUserName,
    id: generatedId,
    created_at: new Date().toISOString(),
    user_id: effectiveUserId,
  };

  if (!supabase) {
    const savedLocally = saveLocalLog(logToSave);
    if (!savedLocally) {
      return {
        success: false,
        savedLog: logToSave,
        isFallback: true,
        error: '저장에 실패했습니다. 브라우저 저장 공간 또는 네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
      };
    }
    return {
      success: true,
      savedLog: logToSave,
      isFallback: true,
    };
  }

  // Supabase DB 저장 시도 (성공 시 DB UUID 기준으로만 LocalStorage 1회 영속화하여 중복 방지)
  try {
    // outfit_logs 테이블 스키마에 부합하는 컬럼만 추출 (user_id, calculated_cover_temp 등 불일치 컬럼 제외)
    const outfitPayload = {
      user_name: effectiveUserName,
      location_name: input.location_name,
      target_temp: input.target_temp,
      apparent_temp: input.apparent_temp,
      time_slot: input.time_slot,
      selected_outer: normalizedOuter,
      selected_top: input.selected_top,
      selected_bottom: input.selected_bottom,
      selected_items: input.selected_items,
      score: input.score,
      condition: input.condition,
      memo: input.memo ?? null,
      gender: input.gender || 'male',
      total_insulation_score: input.total_insulation_score ?? 0,
    };

    const { data, error } = await supabase
      .from('outfit_logs')
      .insert([outfitPayload])
      .select()
      .single();

    if (!error && data) {
      const savedDbLog = migrateOutfitLog(data as OutfitLog);
      saveLocalLog(savedDbLog);

      // RBAC: temperature_evaluations 테이블에도 동일한 ID로 동기화 기록 (Admin 관리용)
      let syncWarning: string | undefined;
      let failedTables: string[] | undefined;
      try {
        const { error: evalInsertError } = await supabase
          .from('temperature_evaluations')
          .insert([
            {
              id: data.id,
              user_id: effectiveUserId && isUuid(effectiveUserId) ? effectiveUserId : null,
              user_name: effectiveUserName,
              location_name: input.location_name,
              target_temp: input.target_temp,
              apparent_temp: input.apparent_temp,
              time_slot: input.time_slot,
              selected_outer: normalizedOuter,
              selected_top: input.selected_top,
              selected_bottom: input.selected_bottom,
              selected_items: input.selected_items,
              score: input.score,
              rating: input.score,
              condition: input.condition,
              memo: input.memo ?? null,
              gender: input.gender || 'male',
              total_insulation_score: input.total_insulation_score ?? 0,
            },
          ]);

        if (evalInsertError) {
          console.warn('temperature_evaluations sync error:', evalInsertError.message);
          syncWarning = `관리자 평가 목록 동기화가 지연되었습니다 (${evalInsertError.message}).`;
          failedTables = ['temperature_evaluations'];
        }
      } catch (syncErr) {
        const syncMsg = getErrorMessage(syncErr, '알 수 없는 오류');
        console.warn('temperature_evaluations sync notice:', syncErr);
        syncWarning = `관리자 평가 목록 동기화가 지연되었습니다 (${syncMsg}).`;
        failedTables = ['temperature_evaluations'];
      }

      return {
        success: true,
        savedLog: savedDbLog,
        isFallback: false,
        ...(syncWarning
          ? {
              syncWarning,
              failedTables,
              recordId: data.id,
              targetId: data.id,
              partialSuccess: true,
            }
          : {
              recordId: data.id,
              targetId: data.id,
            }),
      };
    }

    if (error) {
      console.warn('Supabase outfit_logs insert error, using local fallback:', error.message);
    }
  } catch (e) {
    console.warn('Supabase insert exception, using local fallback:', e);
  }

  const savedFallback = saveLocalLog(logToSave);
  if (!savedFallback) {
    return {
      success: false,
      savedLog: logToSave,
      isFallback: true,
      error: '저장에 실패했습니다. 브라우저 저장 공간 또는 네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
    };
  }

  return {
    success: true,
    savedLog: logToSave,
    isFallback: true,
  };
}

// ==========================================
// 온도별 평가 데이터 관리 (RBAC - Admin 전용)
// ==========================================

/**
 * 온도별 평가 데이터 목록 조회 (Supabase RLS 적용: Admin만 접근 가능)
 */
export async function fetchTemperatureEvaluations(): Promise<{
  data: TemperatureEvaluation[];
  error?: string;
}> {
  const client = supabase;
  if (!client) {
    return { data: [], error: 'Supabase 클라이언트가 설정되지 않았습니다.' };
  }

  try {
    const paginated = await fetchPaginatedRows<TemperatureEvaluation>(async (from, to) => {
      const { data, error } = await client
        .from('temperature_evaluations')
        .select(TEMP_EVAL_SELECT_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to);

      return {
        data: (data as TemperatureEvaluation[] | null) ?? null,
        error: error ? { message: error.message } : null,
      };
    });

    if (paginated.error) {
      console.error('fetchTemperatureEvaluations error:', paginated.error);
      return { data: [], error: paginated.error };
    }

    return {
      data: paginated.data.map((l) => migrateOutfitLog(l)),
    };
  } catch (err: unknown) {
    console.error('fetchTemperatureEvaluations exception:', err);
    return { data: [], error: getErrorMessage(err, '데이터를 불러오는 중 오류가 발생했습니다.') };
  }
}

/**
 * 온도별 평가 데이터 항목 수정 (Admin 전용 - outfit_logs 및 LocalStorage 연쇄 동기화)
 */
export async function updateTemperatureEvaluation(
  id: string,
  updates: Partial<TemperatureEvaluation>
): Promise<{ success: boolean; data?: TemperatureEvaluation } & StorageMutationMeta> {
  const client = supabase;
  if (!client) {
    return { success: false, error: 'Supabase 클라이언트가 설정되지 않았습니다.', targetId: id };
  }

  let evalUpdated = false;
  let updatedEval: TemperatureEvaluation | undefined;

  try {
    const evalPayload =
      updates.score !== undefined ? { ...updates, rating: updates.score } : updates;
    const { data: evalRows, error } = await client
      .from('temperature_evaluations')
      .update(evalPayload)
      .eq('id', id)
      .select();

    if (error || !evalRows || evalRows.length === 0) {
      return {
        success: false,
        error: error?.message || '수정할 평가 기록을 찾을 수 없거나 수정 권한이 없습니다.',
        failedTables: ['temperature_evaluations'],
        targetId: id,
        partialSuccess: false,
      };
    }

    updatedEval = evalRows[0] as TemperatureEvaluation;
    evalUpdated = true;

    // outfit_logs 테이블에도 실시간 동기화 (과거 리콜 즉시 반영, 라이브 스키마 호환 필드만 추출)
    const outfitUpdates: OutfitLogUpdatePayload = {};
    if (updates.target_temp !== undefined) outfitUpdates.target_temp = updates.target_temp;
    if (updates.apparent_temp !== undefined) outfitUpdates.apparent_temp = updates.apparent_temp;
    if (updates.score !== undefined) outfitUpdates.score = updates.score;
    if (updates.condition !== undefined) outfitUpdates.condition = updates.condition;
    if (updates.memo !== undefined) outfitUpdates.memo = updates.memo;
    if (updates.selected_outer !== undefined) outfitUpdates.selected_outer = updates.selected_outer;
    if (updates.selected_top !== undefined) outfitUpdates.selected_top = updates.selected_top;
    if (updates.selected_bottom !== undefined) outfitUpdates.selected_bottom = updates.selected_bottom;
    if (updates.selected_items !== undefined) outfitUpdates.selected_items = updates.selected_items;
    if (updates.total_insulation_score !== undefined) {
      outfitUpdates.total_insulation_score = updates.total_insulation_score;
    }
    if (updates.gender !== undefined) outfitUpdates.gender = updates.gender;

    let syncWarning: string | undefined;

    if (Object.keys(outfitUpdates).length > 0) {
      const { data: outfitRows, error: outfitSyncError } = await client
        .from('outfit_logs')
        .update(outfitUpdates)
        .eq('id', id)
        .select('id');

      if (outfitSyncError) {
        return {
          success: false,
          data: updatedEval,
          error: `평가 수정 후 과거 기록(outfit_logs) 동기화 실패: ${outfitSyncError.message}`,
          failedTables: ['outfit_logs'],
          targetId: id,
          partialSuccess: true,
        };
      }

      if (!outfitRows || outfitRows.length === 0) {
        const { data: existingOutfitRow, error: outfitCheckError } = await client
          .from('outfit_logs')
          .select('id')
          .eq('id', id)
          .maybeSingle();

        if (outfitCheckError || existingOutfitRow) {
          return {
            success: false,
            data: updatedEval,
            error: outfitCheckError
              ? `평가 수정 후 과거 기록(outfit_logs) 동기화 상태 확인 실패: ${outfitCheckError.message}`
              : '평가 기록은 수정되었으나 과거 기록(outfit_logs)이 갱신되지 않았습니다(권한 또는 정책을 확인해 주세요).',
            failedTables: ['outfit_logs'],
            targetId: id,
            partialSuccess: true,
          };
        }

        syncWarning =
          '평가 기록은 수정되었으나 연결된 과거 기록(outfit_logs) 행이 존재하지 않아 평가 테이블만 반영되었습니다.';
      }
    }

    // LocalStorage 실시간 동기화 (memo: null 보존)
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_LOGS_KEY);
        if (raw) {
          const logs: OutfitLog[] = JSON.parse(raw);
          const updatedLogs = logs.map((l) =>
            l.id === id
              ? {
                  ...l,
                  ...outfitUpdates,
                  memo: outfitUpdates.memo !== undefined ? outfitUpdates.memo : l.memo,
                }
              : l
          );
          localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(updatedLogs));
          invalidateLocalLogsCache();
        }
      } catch (e) {
        console.warn('local storage update warning:', e);
      }
      window.dispatchEvent(new Event('weather_outfit_logs_changed'));
    }

    return {
      success: true,
      data: updatedEval,
      targetId: id,
      ...(syncWarning ? { syncWarning } : {}),
    };
  } catch (err: unknown) {
    return {
      success: false,
      ...(updatedEval ? { data: updatedEval } : {}),
      error: getErrorMessage(err, '수정 중 오류가 발생했습니다.'),
      failedTables: evalUpdated ? ['outfit_logs'] : ['temperature_evaluations'],
      targetId: id,
      partialSuccess: evalUpdated,
    };
  }
}

/**
 * 복장 로그(outfit_logs) 데이터 항목 수정 (HistoryRecall & Admin 공통)
 */
export async function updateOutfitLog(
  id: string,
  updates: Partial<OutfitLog>,
  options?: { primaryTable?: SyncTargetTable }
): Promise<{ success: boolean; data?: OutfitLog } & StorageMutationMeta> {
  const primaryTable: SyncTargetTable = options?.primaryTable ?? 'outfit_logs';
  const secondaryTable: SyncTargetTable =
    primaryTable === 'outfit_logs' ? 'temperature_evaluations' : 'outfit_logs';

  const outfitUpdates: OutfitLogUpdatePayload = {};
  if (updates.target_temp !== undefined) outfitUpdates.target_temp = updates.target_temp;
  if (updates.apparent_temp !== undefined) outfitUpdates.apparent_temp = updates.apparent_temp;
  if (updates.score !== undefined) outfitUpdates.score = updates.score;
  if (updates.condition !== undefined) outfitUpdates.condition = updates.condition;
  if (updates.memo !== undefined) outfitUpdates.memo = updates.memo;
  if (updates.selected_outer !== undefined) outfitUpdates.selected_outer = updates.selected_outer;
  if (updates.selected_top !== undefined) outfitUpdates.selected_top = updates.selected_top;
  if (updates.selected_bottom !== undefined) outfitUpdates.selected_bottom = updates.selected_bottom;
  if (updates.selected_items !== undefined) outfitUpdates.selected_items = updates.selected_items;
  if (updates.total_insulation_score !== undefined) {
    outfitUpdates.total_insulation_score = updates.total_insulation_score;
  }
  if (updates.gender !== undefined) outfitUpdates.gender = updates.gender;

  const evalUpdates =
    outfitUpdates.score !== undefined
      ? { ...outfitUpdates, rating: outfitUpdates.score }
      : outfitUpdates;

  let syncWarning: string | undefined;

  // 1. 원격 Supabase DB 수정 (원본 테이블 우선 갱신 + 반대편 0행 정합성 검증)
  const client = supabase;
  if (client && isUuid(id) && Object.keys(outfitUpdates).length > 0) {
    let primaryUpdated = false;
    try {
      const primaryPayload = primaryTable === 'outfit_logs' ? outfitUpdates : evalUpdates;
      const { data: primaryRows, error: primaryError } = await client
        .from(primaryTable)
        .update(primaryPayload)
        .eq('id', id)
        .select('id');

      if (primaryError || !primaryRows || primaryRows.length === 0) {
        return {
          success: false,
          error:
            primaryError?.message ||
            '수정할 대상 기록을 찾을 수 없거나 수정 권한이 없습니다.',
          failedTables: [primaryTable],
          targetId: id,
          partialSuccess: false,
        };
      }

      primaryUpdated = true;

      const secondaryPayload = secondaryTable === 'outfit_logs' ? outfitUpdates : evalUpdates;
      const { data: secondaryRows, error: secondaryError } = await client
        .from(secondaryTable)
        .update(secondaryPayload)
        .eq('id', id)
        .select('id');

      if (secondaryError) {
        return {
          success: false,
          error: `원본 테이블(${primaryTable}) 수정 후 ${secondaryTable} 동기화 실패: ${secondaryError.message}`,
          failedTables: [secondaryTable],
          targetId: id,
          partialSuccess: true,
        };
      }

      if (!secondaryRows || secondaryRows.length === 0) {
        const { data: existingSecondaryRow, error: secondaryCheckError } = await client
          .from(secondaryTable)
          .select('id')
          .eq('id', id)
          .maybeSingle();

        if (secondaryCheckError || existingSecondaryRow) {
          return {
            success: false,
            error: secondaryCheckError
              ? `${secondaryTable} 동기화 상태 확인 실패: ${secondaryCheckError.message}`
              : `원본 테이블(${primaryTable})은 수정되었으나 ${secondaryTable} 기록이 갱신되지 않았습니다(권한 또는 정책을 확인해 주세요).`,
            failedTables: [secondaryTable],
            targetId: id,
            partialSuccess: true,
          };
        }

        syncWarning = `원본 기록은 수정되었으나 연동 테이블(${secondaryTable})에 해당 기록이 없어 원본 테이블만 반영되었습니다.`;
      }
    } catch (err: unknown) {
      return {
        success: false,
        error: getErrorMessage(err, '수정 요청 중 네트워크 오류가 발생했습니다.'),
        failedTables: primaryUpdated ? [secondaryTable] : [primaryTable],
        targetId: id,
        partialSuccess: primaryUpdated,
      };
    }
  }

  // 2. LocalStorage 실시간 동기화 (로컬 전용 ID 실패 시 에러 반환)
  const isLocalOnlyTarget = !client || !isUuid(id);
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_LOGS_KEY);
      const logs: OutfitLog[] = raw ? JSON.parse(raw) : DEFAULT_SEED_LOGS;
      const hasTarget = logs.some((l) => l.id === id);

      if (isLocalOnlyTarget && !hasTarget) {
        return {
          success: false,
          error: '브라우저 저장소에서 수정할 기록을 찾을 수 없습니다.',
          targetId: id,
        };
      }

      if (hasTarget) {
        const updatedLogs = logs.map((l) =>
          l.id === id
            ? {
                ...l,
                ...outfitUpdates,
                memo: outfitUpdates.memo !== undefined ? outfitUpdates.memo : l.memo,
              }
            : l
        );
        localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(updatedLogs));
        invalidateLocalLogsCache();
      }
    } catch (e) {
      console.warn('local storage update warning:', e);
      if (isLocalOnlyTarget) {
        return {
          success: false,
          error: '브라우저 저장소 업데이트에 실패했습니다.',
          targetId: id,
        };
      }
    }
    window.dispatchEvent(new Event('weather_outfit_logs_changed'));
  } else if (isLocalOnlyTarget) {
    return {
      success: false,
      error: '브라우저 저장소 업데이트에 실패했습니다.',
      targetId: id,
    };
  }

  return {
    success: true,
    targetId: id,
    ...(syncWarning ? { syncWarning } : {}),
  };
}

/**
 * 온도별 평가 데이터 항목 삭제 (Admin 전용 - ID 정확 일치 기준 삭제, 복합 조건 삭제 금지)
 */
export async function deleteTemperatureEvaluation(
  target: string | TemperatureEvaluation | OutfitLog
): Promise<{ success: boolean } & StorageMutationMeta> {
  const targetId = typeof target === 'string' ? target : target.id;
  if (!targetId) {
    return { success: false, error: '삭제할 대상 ID가 없습니다.' };
  }

  const client = supabase;
  const isRemoteTarget = Boolean(client && isUuid(targetId));
  let evalDeletedCount = 0;
  let outfitDeletedCount = 0;
  let evalAttemptedError = false;
  let outfitAttemptedError = false;

  if (isRemoteTarget && client) {
    const failedTables: SyncTargetTable[] = [];
    const errors: string[] = [];

    try {
      // 1. temperature_evaluations 테이블에서 ID 일치 항목 삭제 (trg_temp_eval_delete가 outfit_logs를 연쇄 삭제할 수 있음)
      const { data: evalDeletedRows, error: evalError } = await client
        .from('temperature_evaluations')
        .delete()
        .eq('id', targetId)
        .select('id');

      if (evalError) {
        evalAttemptedError = true;
        failedTables.push('temperature_evaluations');
        errors.push(evalError.message);
      } else {
        evalDeletedCount = evalDeletedRows?.length ?? 0;
      }

      // 2. outfit_logs 테이블에서도 ID 일치 항목 삭제 (트리거로 이미 삭제된 경우 0건 + 부재 확인 시 정상)
      const { data: outfitDeletedRows, error: outfitError } = await client
        .from('outfit_logs')
        .delete()
        .eq('id', targetId)
        .select('id');

      if (outfitError) {
        outfitAttemptedError = true;
        failedTables.push('outfit_logs');
        errors.push(outfitError.message);
      } else {
        outfitDeletedCount = outfitDeletedRows?.length ?? 0;
      }

      if (failedTables.length > 0) {
        return {
          success: false,
          error: errors.join(' / ') || '데이터 삭제 중 오류가 발생했습니다.',
          failedTables,
          targetId,
          partialSuccess: evalDeletedCount > 0 || outfitDeletedCount > 0,
        };
      }

      if (evalDeletedCount === 0 && outfitDeletedCount === 0) {
        return {
          success: false,
          error: '원격 데이터베이스에서 삭제할 기록을 찾을 수 없거나 삭제 권한이 없습니다.',
          failedTables: ['temperature_evaluations', 'outfit_logs'],
          targetId,
          partialSuccess: false,
        };
      }

      if ((evalDeletedCount === 0) !== (outfitDeletedCount === 0)) {
        const zeroTable: SyncTargetTable =
          evalDeletedCount === 0 ? 'temperature_evaluations' : 'outfit_logs';
        const { data: remainingRow, error: checkError } = await client
          .from(zeroTable)
          .select('id')
          .eq('id', targetId)
          .maybeSingle();

        if (checkError || remainingRow) {
          return {
            success: false,
            partialSuccess: true,
            failedTables: [zeroTable],
            targetId,
            error: checkError
              ? `부분 삭제 후 ${zeroTable} 잔존 여부 확인 실패: ${checkError.message}`
              : `일부 테이블에서만 삭제되었고 ${zeroTable}에 기록이 남아 있습니다(삭제 권한 또는 정책을 확인해 주세요).`,
          };
        }
      }
    } catch (err: unknown) {
      const remainingTables: SyncTargetTable[] = [];
      if (evalDeletedCount === 0 && !evalAttemptedError) {
        remainingTables.push('temperature_evaluations');
      }
      if (outfitDeletedCount === 0 && !outfitAttemptedError) {
        remainingTables.push('outfit_logs');
      }
      return {
        success: false,
        error: getErrorMessage(err, '데이터 삭제 중 오류가 발생했습니다.'),
        failedTables:
          remainingTables.length > 0
            ? remainingTables
            : ['temperature_evaluations', 'outfit_logs'],
        targetId,
        partialSuccess: evalDeletedCount > 0 || outfitDeletedCount > 0,
      };
    }

    // 원격 삭제 완료 검증 후 로컬 스토리지 캐시(weather_outfit_logs_v3) 정리
    const localSavedOk = removeLocalLog(targetId);
    if (typeof window !== 'undefined' && !localSavedOk) {
      return {
        success: false,
        error: '원격 기록은 삭제되었으나 브라우저 저장소 캐시 정리에 실패했습니다.',
        targetId,
        partialSuccess: true,
      };
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('weather_outfit_logs_changed'));
    }

    return { success: true, targetId };
  }

  // 비원격(로컬 전용 ID 또는 !supabase) 삭제 경로
  const hadLocal = hasLocalLogById(targetId);
  const localSavedOk = removeLocalLog(targetId);
  const deletedLocally = hadLocal && localSavedOk;

  if (typeof window !== 'undefined' && !localSavedOk) {
    return {
      success: false,
      error: '브라우저 저장소에서 기록 삭제 저장에 실패했습니다.',
      targetId,
    };
  }

  if (!deletedLocally) {
    return {
      success: false,
      error: '브라우저 저장소에서 삭제할 기록을 찾을 수 없습니다.',
      targetId,
    };
  }

  // 전역 실시간 갱신 이벤트 전파 (메인 화면 HistoryRecall 즉시 동기화)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('weather_outfit_logs_changed'));
  }

  return { success: true, targetId };
}

/**
 * 이미 생성된 temperature_evaluations 레코드를 outfit_logs에 동기화(재시도용)
 */
export async function syncOutfitLogFromEvaluation(
  record: TemperatureEvaluation
): Promise<{ success: boolean; data?: TemperatureEvaluation } & StorageMutationMeta> {
  if (!supabase) {
    return {
      success: false,
      partialSuccess: true,
      data: record,
      failedTables: ['outfit_logs'],
      targetId: record.id,
      error: 'Supabase 클라이언트가 설정되지 않았습니다.',
    };
  }

  const normalizedOuter = record.selected_outer?.trim() ? record.selected_outer.trim() : '없음';
  const outfitPayload = {
    id: record.id,
    user_name: record.user_name,
    location_name: record.location_name,
    target_temp: record.target_temp,
    apparent_temp: record.apparent_temp,
    time_slot: record.time_slot,
    selected_outer: normalizedOuter,
    selected_top: record.selected_top,
    selected_bottom: record.selected_bottom,
    selected_items: record.selected_items,
    score: record.score,
    condition: record.condition,
    memo: record.memo || null,
    gender: record.gender || 'male',
    total_insulation_score: record.total_insulation_score ?? 0,
  };

  try {
    const { error } = await supabase
      .from('outfit_logs')
      .upsert([outfitPayload], { onConflict: 'id' });

    if (error) {
      return {
        success: false,
        partialSuccess: true,
        data: record,
        failedTables: ['outfit_logs'],
        targetId: record.id,
        error: `과거 착용 기록(outfit_logs) 동기화 실패: ${error.message}`,
      };
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('weather_outfit_logs_changed'));
    }

    return {
      success: true,
      data: record,
      targetId: record.id,
    };
  } catch (err: unknown) {
    return {
      success: false,
      partialSuccess: true,
      data: record,
      failedTables: ['outfit_logs'],
      targetId: record.id,
      error: `과거 착용 기록(outfit_logs) 동기화 오류: ${getErrorMessage(err, '알 수 없는 오류')}`,
    };
  }
}

/**
 * 온도별 평가 데이터 수동 등록 (Admin 전용 - outfit_logs 연쇄 동기화 및 부분 실패 반환)
 */
export async function createTemperatureEvaluation(
  input: NewTemperatureEvaluationInput
): Promise<{ success: boolean; data?: TemperatureEvaluation } & StorageMutationMeta> {
  if (!supabase) {
    return { success: false, error: 'Supabase 클라이언트가 설정되지 않았습니다.' };
  }

  try {
    const normalizedOuter = input.selected_outer?.trim() ? input.selected_outer.trim() : '없음';
    const evalPayload = {
      user_id: input.user_id && isUuid(input.user_id) ? input.user_id : null,
      user_name: input.user_name,
      location_name: input.location_name,
      target_temp: input.target_temp,
      apparent_temp: input.apparent_temp,
      time_slot: input.time_slot,
      selected_outer: normalizedOuter,
      selected_top: input.selected_top,
      selected_bottom: input.selected_bottom,
      selected_items: input.selected_items,
      score: input.score,
      rating: input.score,
      condition: input.condition,
      memo: input.memo || null,
      gender: input.gender || 'male',
      total_insulation_score: input.total_insulation_score ?? 0,
    };

    const { data, error } = await supabase
      .from('temperature_evaluations')
      .insert([evalPayload])
      .select()
      .single();

    if (error || !data) {
      return {
        success: false,
        error: error?.message || '온도별 평가 데이터 등록에 실패했습니다.',
        failedTables: ['temperature_evaluations'],
      };
    }

    const createdRecord = data as TemperatureEvaluation;
    const syncRes = await syncOutfitLogFromEvaluation(createdRecord);

    if (!syncRes.success) {
      return syncRes;
    }

    return { success: true, data: createdRecord, targetId: createdRecord.id };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, '등록 중 오류가 발생했습니다.') };
  }
}

