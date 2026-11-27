-- =========================================================================
-- Migration: Harden Sync Triggers, Admin Verification, and Profiles RLS
-- File: supabase/migrations/20261127_harden_triggers_and_admin_rbac.sql
-- =========================================================================
--
-- [적용 전 운영 DB 상태 대조 및 불일치 진단용 읽기 전용 쿼리]
-- 1) 함수·트리거·정책 점검:
-- SELECT proname, pg_get_functiondef(oid)
-- FROM pg_proc
-- WHERE pronamespace = 'public'::regnamespace
--   AND proname IN (
--     'sync_temp_eval_delete_to_outfit_logs',
--     'sync_temp_eval_update_to_outfit_logs',
--     'is_admin',
--     'keep_alive_ping',
--     'admin_delete_profile_with_logs',
--     'admin_rename_profile_with_logs'
--   );
--
-- SELECT tgname, tgrelid::regclass, pg_get_triggerdef(oid)
-- FROM pg_trigger
-- WHERE NOT tgisinternal
--   AND tgrelid IN ('public.temperature_evaluations'::regclass, 'public.profiles'::regclass);
--
-- SELECT schemaname, tablename, policyname, cmd, roles, qual, with_check
-- FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('profiles', 'temperature_evaluations', 'outfit_logs');
--
-- 2) 기존 시드 이관(add_admin_rbac_evaluations.sql)으로 인한 평가-로그 ID 불일치 건수 확인:
-- SELECT
--   COUNT(*) FILTER (WHERE o.id IS NULL) AS eval_without_matching_log_id,
--   COUNT(*) FILTER (WHERE te.id IS NULL) AS log_without_matching_eval_id
-- FROM public.temperature_evaluations te
-- FULL OUTER JOIN public.outfit_logs o ON te.id = o.id;
-- =========================================================================

-- 1. DELETE 트리거 함수 강화: ID 정확 일치(WHERE id = OLD.id)만 삭제 허용
CREATE OR REPLACE FUNCTION public.sync_temp_eval_delete_to_outfit_logs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    DELETE FROM public.outfit_logs
    WHERE id = OLD.id;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_temp_eval_delete_to_outfit_logs() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_temp_eval_delete ON public.temperature_evaluations;
CREATE TRIGGER trg_temp_eval_delete
AFTER DELETE ON public.temperature_evaluations
FOR EACH ROW
EXECUTE FUNCTION public.sync_temp_eval_delete_to_outfit_logs();

-- 2. UPDATE 트리거 함수 강화: ID 정확 일치(WHERE id = NEW.id)만 갱신 허용
--    (라이브 outfit_logs 스키마와 호환되는 컬럼만 동기화: user_id, calculated_cover_temp 제외)
CREATE OR REPLACE FUNCTION public.sync_temp_eval_update_to_outfit_logs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.outfit_logs
    SET
        target_temp = NEW.target_temp,
        apparent_temp = NEW.apparent_temp,
        score = NEW.score,
        condition = NEW.condition,
        memo = NEW.memo,
        selected_outer = NEW.selected_outer,
        selected_top = NEW.selected_top,
        selected_bottom = NEW.selected_bottom,
        selected_items = NEW.selected_items,
        gender = COALESCE(NEW.gender, gender),
        total_insulation_score = COALESCE(NEW.total_insulation_score, total_insulation_score)
    WHERE id = NEW.id;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_temp_eval_update_to_outfit_logs() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_temp_eval_update ON public.temperature_evaluations;
CREATE TRIGGER trg_temp_eval_update
AFTER UPDATE ON public.temperature_evaluations
FOR EACH ROW
EXECUTE FUNCTION public.sync_temp_eval_update_to_outfit_logs();

-- 3. 관리자 계정의 서버 전용 raw_app_meta_data.role = 'admin' 멱등 보정
--    (사용자 편집 가능한 raw_user_meta_data 및 profiles.role/email은 신뢰하지 않음)
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
WHERE (
    id = 'cc4a3175-6560-4a1b-9d6a-1390858fe311'
    OR (LOWER(COALESCE(email, '')) = 'ray0412@kakao.com' AND email_confirmed_at IS NOT NULL)
)
  AND LOWER(COALESCE(raw_app_meta_data->>'role', '')) IS DISTINCT FROM 'admin';

-- 4. 관리자 판별 함수 public.is_admin(lookup_uid) 단일 근거화
--    - 오직 auth.users.raw_app_meta_data->>'role' = 'admin'만 신뢰
--    - PostgREST JWT role 판별에 auth.jwt()->>'role' 사용
--    - 비특권 호출자는 본인(auth.uid()) 외 임의 UUID 조회 불가
--    - current_user가 아닌 session_user로 연결 주체 판별
CREATE OR REPLACE FUNCTION public.is_admin(lookup_uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_jwt_role TEXT := COALESCE(auth.jwt()->>'role', '');
    v_is_privileged BOOLEAN := (v_jwt_role = 'service_role')
        OR (session_user IN ('postgres', 'supabase_admin'));
    v_target_uid UUID;
    v_is_admin BOOLEAN := false;
BEGIN
    IF NOT v_is_privileged THEN
        IF auth.uid() IS NULL THEN
            RETURN false;
        END IF;
        IF lookup_uid IS NOT NULL AND lookup_uid IS DISTINCT FROM auth.uid() THEN
            RETURN false;
        END IF;
        v_target_uid := auth.uid();
    ELSE
        v_target_uid := COALESCE(lookup_uid, auth.uid());
    END IF;

    IF v_target_uid IS NULL THEN
        RETURN false;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.id = v_target_uid
          AND LOWER(COALESCE(u.raw_app_meta_data->>'role', '')) = 'admin'
    ) INTO v_is_admin;

    RETURN v_is_admin;
END;
$$;

REVOKE ALL ON FUNCTION public.is_admin(UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_admin(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_admin(UUID) TO authenticated, service_role;

-- 5. Keep-Alive 전용 무데이터 RPC 함수 (익명 키가 profiles 테이블을 읽지 않도록 분리)
CREATE OR REPLACE FUNCTION public.keep_alive_ping()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT true;
$$;

REVOKE ALL ON FUNCTION public.keep_alive_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.keep_alive_ping() TO anon, authenticated, service_role;

-- 6. public.profiles role 컬럼 정합성 동기화 및 클라이언트 변조 차단
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user';
UPDATE public.profiles SET role = 'user' WHERE role IS NULL;
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'user';

UPDATE public.profiles p
SET role = CASE
    WHEN EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.id = p.id
          AND LOWER(COALESCE(u.raw_app_meta_data->>'role', '')) = 'admin'
    ) THEN 'admin'
    ELSE 'user'
END
WHERE p.role IS DISTINCT FROM CASE
    WHEN EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.id = p.id
          AND LOWER(COALESCE(u.raw_app_meta_data->>'role', '')) = 'admin'
    ) THEN 'admin'
    ELSE 'user'
END;

CREATE OR REPLACE FUNCTION public.protect_profile_role_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_jwt_role TEXT := COALESCE(auth.jwt()->>'role', '');
    v_is_privileged BOOLEAN := (v_jwt_role = 'service_role')
        OR (session_user IN ('postgres', 'supabase_admin'));
BEGIN
    IF v_is_privileged OR public.is_admin(auth.uid()) THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.role IS NULL THEN
            NEW.role := 'user';
        ELSIF LOWER(NEW.role) <> 'user' THEN
            RAISE EXCEPTION 'Insufficient privileges to set profile role'
                USING ERRCODE = '42501';
        ELSE
            NEW.role := 'user';
        END IF;
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Insufficient privileges to modify profile role'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN
            RAISE EXCEPTION 'Profile name must be updated via admin_rename_profile_with_logs'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_role_column() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_profile_role ON public.profiles;
CREATE TRIGGER trg_protect_profile_role
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profile_role_column();

-- 7. public.profiles 테이블 권한 및 RLS 강화
--    - anon 권한 전면 회수 (관리자 UUID·이메일·역할 열거 차단, Keep-Alive는 keep_alive_ping 사용)
--    - authenticated는 UPDATE 시 avatar_url, email 컬럼만 허용 (이름 변경은 admin_rename_profile_with_logs RPC 강제)
--    - SELECT/INSERT/UPDATE: 본인(auth.uid() = id) 또는 관리자(public.is_admin)만 허용
--    - DELETE: 관리자(public.is_admin)만 허용
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.profiles FROM authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.profiles TO authenticated;
GRANT UPDATE (avatar_url, email) ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles TO service_role;

DROP POLICY IF EXISTS "Allow anon select profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow anon insert profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow anon update profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow anon delete profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow public read access to profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow public insert to profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow read profiles for keep-alive and app" ON public.profiles;
DROP POLICY IF EXISTS "Users can read own profile or admin" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can delete profiles" ON public.profiles;

CREATE POLICY "Users can read own profile or admin"
ON public.profiles
FOR SELECT
TO authenticated
USING (auth.uid() = id OR public.is_admin(auth.uid()));

CREATE POLICY "Users can insert own profile"
ON public.profiles
FOR INSERT
TO authenticated
WITH CHECK (
    (auth.uid() = id AND COALESCE(role, 'user') = 'user')
    OR public.is_admin(auth.uid())
);

CREATE POLICY "Users can update own profile"
ON public.profiles
FOR UPDATE
TO authenticated
USING (auth.uid() = id OR public.is_admin(auth.uid()))
WITH CHECK (auth.uid() = id OR public.is_admin(auth.uid()));

CREATE POLICY "Admins can delete profiles"
ON public.profiles
FOR DELETE
TO authenticated
USING (public.is_admin(auth.uid()));

-- 8. 관리자 전용 트랜잭션 프로필 연쇄 삭제 RPC
CREATE OR REPLACE FUNCTION public.admin_delete_profile_with_logs(target_profile_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_jwt_role TEXT := COALESCE(auth.jwt()->>'role', '');
    v_is_privileged BOOLEAN := (v_jwt_role = 'service_role')
        OR (session_user IN ('postgres', 'supabase_admin'));
    v_deleted_name TEXT;
BEGIN
    IF NOT (v_is_privileged OR public.is_admin(auth.uid())) THEN
        RAISE EXCEPTION 'Admin privileges required to delete profile'
            USING ERRCODE = '42501';
    END IF;

    IF target_profile_id IS NULL THEN
        RAISE EXCEPTION 'target_profile_id is required'
            USING ERRCODE = '22004';
    END IF;

    DELETE FROM public.profiles
    WHERE id = target_profile_id
    RETURNING name INTO v_deleted_name;

    IF v_deleted_name IS NULL THEN
        RAISE EXCEPTION 'Profile not found'
            USING ERRCODE = 'P0002';
    END IF;

    DELETE FROM public.temperature_evaluations
    WHERE user_id = target_profile_id
       OR (user_id IS NULL AND user_name = v_deleted_name);

    DELETE FROM public.outfit_logs o
    WHERE o.user_name = v_deleted_name
      AND NOT EXISTS (
          SELECT 1
          FROM public.temperature_evaluations te
          WHERE te.id = o.id
            AND te.user_id IS NOT NULL
            AND te.user_id <> target_profile_id
      );

    RETURN target_profile_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_profile_with_logs(UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_delete_profile_with_logs(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_profile_with_logs(UUID) TO authenticated, service_role;

-- 9. 관리자 전용 트랜잭션 프로필 이름 변경 RPC (profiles, temperature_evaluations, outfit_logs 원자적 동기화)
CREATE OR REPLACE FUNCTION public.admin_rename_profile_with_logs(
    target_profile_id UUID,
    new_name TEXT
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_jwt_role TEXT := COALESCE(auth.jwt()->>'role', '');
    v_is_privileged BOOLEAN := (v_jwt_role = 'service_role')
        OR (session_user IN ('postgres', 'supabase_admin'));
    v_trimmed_name TEXT := btrim(COALESCE(new_name, ''));
    v_old_name TEXT;
    v_updated_profile public.profiles;
BEGIN
    IF NOT (v_is_privileged OR public.is_admin(auth.uid())) THEN
        RAISE EXCEPTION 'Admin privileges required to rename profile'
            USING ERRCODE = '42501';
    END IF;

    IF target_profile_id IS NULL THEN
        RAISE EXCEPTION 'target_profile_id is required'
            USING ERRCODE = '22004';
    END IF;

    IF v_trimmed_name = '' THEN
        RAISE EXCEPTION 'new_name cannot be blank'
            USING ERRCODE = '22023';
    END IF;

    SELECT name
    INTO v_old_name
    FROM public.profiles
    WHERE id = target_profile_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found'
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.profiles
    SET name = v_trimmed_name
    WHERE id = target_profile_id
    RETURNING * INTO v_updated_profile;

    UPDATE public.temperature_evaluations
    SET user_name = v_trimmed_name
    WHERE user_id = target_profile_id
       OR (user_id IS NULL AND user_name = v_old_name);

    UPDATE public.outfit_logs o
    SET user_name = v_trimmed_name
    WHERE (
        o.user_name = v_old_name
        AND NOT EXISTS (
            SELECT 1
            FROM public.temperature_evaluations te
            WHERE te.id = o.id
              AND te.user_id IS NOT NULL
              AND te.user_id <> target_profile_id
        )
    )
       OR EXISTS (
        SELECT 1
        FROM public.temperature_evaluations te
        WHERE te.id = o.id
          AND te.user_id = target_profile_id
    );

    RETURN v_updated_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_rename_profile_with_logs(UUID, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_rename_profile_with_logs(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_rename_profile_with_logs(UUID, TEXT) TO authenticated, service_role;

-- 10. PostgREST 스키마 캐시 리로드
NOTIFY pgrst, 'reload schema';

-- =========================================================================
-- [적용 후 검증용 읽기 전용 SQL]
-- SELECT id, email, raw_app_meta_data FROM auth.users
-- WHERE id = 'cc4a3175-6560-4a1b-9d6a-1390858fe311' OR LOWER(email) = 'ray0412@kakao.com';
--
-- SELECT public.is_admin();       -- 관리자 로그인 시 true, 일반/비로그인 시 false
-- SELECT public.keep_alive_ping(); -- true
-- =========================================================================
