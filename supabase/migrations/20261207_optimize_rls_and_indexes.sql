-- =========================================================================
-- Migration: Optimize RLS Policies (STABLE + initPlan) and Query Indexes
-- File: supabase/migrations/20261207_optimize_rls_and_indexes.sql
-- =========================================================================

-- 1. public.is_admin(lookup_uid)에 STABLE 지정 추가
--    (기존 SECURITY DEFINER, search_path, 보안 판별 로직, 실행 권한 100% 보존)
CREATE OR REPLACE FUNCTION public.is_admin(lookup_uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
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

-- 2. public.profiles RLS 정책 initPlan 래핑 최적화 (권한 범위 변경 없음)
DROP POLICY IF EXISTS "Users can read own profile or admin" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can delete profiles" ON public.profiles;

CREATE POLICY "Users can read own profile or admin"
ON public.profiles
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = id OR (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Users can insert own profile"
ON public.profiles
FOR INSERT
TO authenticated
WITH CHECK (
    ((SELECT auth.uid()) = id AND COALESCE(role, 'user') = 'user')
    OR (SELECT public.is_admin((SELECT auth.uid())))
);

CREATE POLICY "Users can update own profile"
ON public.profiles
FOR UPDATE
TO authenticated
USING ((SELECT auth.uid()) = id OR (SELECT public.is_admin((SELECT auth.uid()))))
WITH CHECK ((SELECT auth.uid()) = id OR (SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Admins can delete profiles"
ON public.profiles
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin((SELECT auth.uid()))));

-- 3. public.temperature_evaluations 관리자 전용 UPDATE/DELETE 정책 initPlan 래핑
--    (게스트/전체 SELECT·INSERT 정책은 update_guest_evaluations_and_rls.sql 정의 그대로 유지)
DROP POLICY IF EXISTS "Admin update temperature_evaluations" ON public.temperature_evaluations;
DROP POLICY IF EXISTS "Admin delete temperature_evaluations" ON public.temperature_evaluations;

CREATE POLICY "Admin update temperature_evaluations"
ON public.temperature_evaluations
FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin((SELECT auth.uid()))))
WITH CHECK ((SELECT public.is_admin((SELECT auth.uid()))));

CREATE POLICY "Admin delete temperature_evaluations"
ON public.temperature_evaluations
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin((SELECT auth.uid()))));

-- 4. 조회/페이지네이션 쿼리 패턴 맞춤형 복합 인덱스 추가 (멱등)
CREATE INDEX IF NOT EXISTS idx_outfit_logs_user_name_created_id
    ON public.outfit_logs (user_name, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_outfit_logs_created_id
    ON public.outfit_logs (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_temp_eval_created_id
    ON public.temperature_evaluations (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_temp_eval_user_id
    ON public.temperature_evaluations (user_id);

-- 5. PostgREST 스키마 캐시 리로드
NOTIFY pgrst, 'reload schema';

-- =========================================================================
-- [적용 후 검증용 읽기 전용 SQL]
-- SELECT proname, provolatile, prosecdef
-- FROM pg_proc
-- WHERE pronamespace = 'public'::regnamespace
--   AND proname = 'is_admin';
--   -- 기대 결과: provolatile = 's' (STABLE), prosecdef = true
--
-- SELECT schemaname, tablename, policyname, cmd, qual, with_check
-- FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('profiles', 'temperature_evaluations')
-- ORDER BY tablename, policyname;
--
-- SELECT tablename, indexname, indexdef
-- FROM pg_indexes
-- WHERE schemaname = 'public'
--   AND tablename IN ('outfit_logs', 'temperature_evaluations')
-- ORDER BY tablename, indexname;
-- =========================================================================
