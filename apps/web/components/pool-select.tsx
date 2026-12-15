'use client';

import { useApi } from '@/lib/hooks';
import { Select } from './ui';

export function PoolSelect({ value, onChange, bidding = false, financialManagerId }: { financialManagerId?: string; value: string; onChange: (id: string) => void; bidding?: boolean }) {
  const pools = useApi<{ items: { id: string; upiId: string; isActive: boolean; approvalStatus: string; financialBankAccount: { financialManagerId: string } | null; label: string | null }[] }>('/default-upis');
  return <Select aria-label="Shared UPI pool" className="w-64" value={value} onChange={e => onChange(e.target.value)}
    placeholder={bidding ? 'Choose manager UPI' : 'All shared pools'}
    options={(pools.data?.items ?? []).filter(p => (!financialManagerId || p.financialBankAccount?.financialManagerId === financialManagerId) && (!bidding || (p.isActive && p.approvalStatus === 'APPROVED'))).map(p => ({
      value: p.id, label: [p.upiId, p.label, !p.isActive && 'Inactive'].filter(Boolean).join(' · '),
    }))} />;
}
