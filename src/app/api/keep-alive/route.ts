import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
};

interface KeepAliveSuccessResponse {
  ok: true;
  table: 'keep_alive_ping' | 'outfit_logs';
  rowCount: number;
  timestamp: string;
}

interface KeepAliveErrorResponse {
  ok: false;
  error: string;
  timestamp: string;
}

type KeepAliveResponse = KeepAliveSuccessResponse | KeepAliveErrorResponse;

/**
 * Authorization 헤더의 Bearer 토큰을 상수 시간 비교로 검증한다.
 */
function isAuthorized(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader) {
    return false;
  }

  const actualBuf = Buffer.from(authHeader, 'utf8');
  const expectedBuf = Buffer.from(`Bearer ${expectedSecret}`, 'utf8');

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Vercel Cron Jobs에서 매일 1회 호출해 Supabase 무료 플랜 일시정지를 방지하는 Keep-Alive 엔드포인트.
 */
export async function GET(request: NextRequest): Promise<NextResponse<KeepAliveResponse>> {
  const timestamp = new Date().toISOString();
  const cronSecret = process.env.CRON_SECRET?.trim();

  if (process.env.NODE_ENV === 'production' && !cronSecret) {
    console.error('[keep-alive] CRON_SECRET is not configured in production');
    return NextResponse.json<KeepAliveResponse>(
      {
        ok: false,
        error: 'Keep-alive endpoint is not properly configured',
        timestamp,
      },
      {
        status: 500,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  if (cronSecret && !isAuthorized(request.headers.get('authorization'), cronSecret)) {
    return NextResponse.json<KeepAliveResponse>(
      {
        ok: false,
        error: 'Unauthorized',
        timestamp,
      },
      {
        status: 401,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  if (!supabase) {
    console.error('[keep-alive] Supabase client is not configured');
    return NextResponse.json<KeepAliveResponse>(
      {
        ok: false,
        error: 'Service configuration error',
        timestamp,
      },
      {
        status: 500,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  try {
    const { data: pingOk, error: pingError } = await supabase.rpc('keep_alive_ping');

    if (!pingError) {
      if (pingOk !== true) {
        console.error('[keep-alive] keep_alive_ping RPC returned unexpected value:', pingOk);
        return NextResponse.json<KeepAliveResponse>(
          {
            ok: false,
            error: 'Database keep-alive check failed',
            timestamp: new Date().toISOString(),
          },
          {
            status: 500,
            headers: NO_STORE_HEADERS,
          }
        );
      }

      return NextResponse.json<KeepAliveResponse>(
        {
          ok: true,
          table: 'keep_alive_ping',
          rowCount: 1,
          timestamp: new Date().toISOString(),
        },
        {
          status: 200,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    const isMissingPingRpc = pingError.code === 'PGRST202';

    if (!isMissingPingRpc) {
      console.error('[keep-alive] Supabase keep_alive_ping RPC failed:', pingError.message);
      return NextResponse.json<KeepAliveResponse>(
        {
          ok: false,
          error: 'Database keep-alive check failed',
          timestamp: new Date().toISOString(),
        },
        {
          status: 500,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    // 마이그레이션 적용 전 호환 폴백 (profiles 비공개화 이후에도 안전하게 id만 최소 조회)
    const { data, error } = await supabase
      .from('outfit_logs')
      .select('id')
      .limit(1);

    if (error) {
      console.error('[keep-alive] Supabase fallback query failed:', error.message);
      return NextResponse.json<KeepAliveResponse>(
        {
          ok: false,
          error: 'Database keep-alive check failed',
          timestamp: new Date().toISOString(),
        },
        {
          status: 500,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    return NextResponse.json<KeepAliveResponse>(
      {
        ok: true,
        table: 'outfit_logs',
        rowCount: data?.length ?? 0,
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected keep-alive error';
    console.error('[keep-alive] Unexpected error:', message);
    return NextResponse.json<KeepAliveResponse>(
      {
        ok: false,
        error: 'Internal server error',
        timestamp: new Date().toISOString(),
      },
      {
        status: 500,
        headers: NO_STORE_HEADERS,
      }
    );
  }
}
