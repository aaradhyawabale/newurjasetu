import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { optimizeInterventionBudget } from '@/server/priority/optimizer';
import { isPriorityModeEnabled, isPriorityDataAvailable } from '@/server/priority/loader';
import { heavyComputeRateLimiter } from '@/server/ai/llm/rate-limiter';
import { getClientIp } from '@/server/utils/response';

export const dynamic = 'force-dynamic';

const OptimizeRequestSchema = z.object({
  budget_ha: z.number({
    required_error: 'budget_ha is required and must be a positive number of hectares',
    invalid_type_error: 'budget_ha must be a numeric value'
  }).finite().positive('budget_ha must be greater than zero').max(1000, 'budget_ha cannot exceed 1000 hectares'),
  objective: z.enum(['cooling', 'population_weighted']).optional().default('cooling'),
  ward: z.string().max(120).optional(),
  candidate_cell_ids: z.array(z.string().max(100)).max(10000).optional(),
  min_greenable_ha: z.number().finite().min(0, 'min_greenable_ha cannot be negative').max(100).optional().default(0.1),
  target_ndvi: z.number().finite().min(0.2).max(1.0).optional().default(0.65)
});

export async function POST(req: NextRequest) {
  try {
    const rate = heavyComputeRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body' },
        { status: 400 }
      );
    }

    const validation = OptimizeRequestSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { 
          error: 'Validation failed for optimize request parameters', 
          details: validation.error.format() 
        },
        { status: 400 }
      );
    }

    const options = validation.data;
    const result = optimizeInterventionBudget(options);

    return NextResponse.json({
      status: result.status,
      data: result
    });
  } catch (error) {
    console.error('[API /api/optimize] Unexpected error:', error);
    return NextResponse.json(
      { error: 'Internal server error during optimization' },
      { status: 500 }
    );
  }
}
