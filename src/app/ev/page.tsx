import React, { Suspense } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { EvPlannerPage } from '@/components/pages/EvPlannerPage';

export const dynamic = 'force-dynamic';

export default function EvRoutePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#FAFAF7]" />}>
      <AppLayout>
        <EvPlannerPage />
      </AppLayout>
    </Suspense>
  );
}
