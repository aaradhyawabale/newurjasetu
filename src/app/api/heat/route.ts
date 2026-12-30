import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getHeatDiagnostics,
  getProvenanceManifest,
  isHeatDataAvailable,
  queryHeatPoint
} from '@/server/heat-engine/loader';
import { generateHeatContext } from '@/server/heat-engine/ai-adapter';
import { heavyComputeRateLimiter } from '@/server/ai/llm/rate-limiter';
import { getClientIp } from '@/server/utils/response';

export const dynamic = 'force-dynamic';

const HeatPointSchema = z.object({
  lng: z.number().finite().min(-180).max(180),
  lat: z.number().finite().min(-90).max(90),
});

export async function GET(req: NextRequest) {
  try {
    if (!isHeatDataAvailable()) {
      return NextResponse.json(
        { 
          error: 'Heat data products not yet available on server.',
          status: 'UNAVAILABLE' 
        }, 
        { status: 404 }
      );
    }

    const diagnostics = getHeatDiagnostics();
    const manifest = getProvenanceManifest();
    const context = generateHeatContext(diagnostics);

    return NextResponse.json({
      status: 'OK',
      diagnostics,
      manifest,
      analysis: context
    });
  } catch (error) {
    console.error('Heat API GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error in Heat API' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const rate = heavyComputeRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429 }
      );
    }

    if (!isHeatDataAvailable()) {
      return NextResponse.json(
        {
          error: 'Heat data products not yet available on server.',
          status: 'UNAVAILABLE'
        },
        { status: 404 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = HeatPointSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid coordinates. Required: finite { lng: [-180,180], lat: [-90,90] }' },
        { status: 400 }
      );
    }

    const { lng, lat } = parsed.data;
    const pointResult = queryHeatPoint(lng, lat);
    const diagnostics = getHeatDiagnostics();
    const context = generateHeatContext(diagnostics, pointResult);

    return NextResponse.json({
      status: 'OK',
      query: pointResult,
      context
    });
  } catch (error) {
    console.error('Heat API POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error in Heat API' },
      { status: 500 }
    );
  }
}
