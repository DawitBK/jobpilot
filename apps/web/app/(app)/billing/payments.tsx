'use client';

import { Badge, Notice, statusTone, Table } from '@/components/ui';
import { useMutation } from '@/components/form';
import { LocalTime } from '@/components/local-time';
import { formatMoney } from '@/lib/format';
import type { PaymentOrder, PlanSpec } from '@/lib/types';

const STATUS: Record<PaymentOrder['status'], string> = {
  PENDING: 'Waiting for payment',
  PAID: 'Paid',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

/** The latest attempts to pay, and a way to ask the provider again when its confirmation is late. */
export function Payments({ orders, plans }: { orders: PaymentOrder[]; plans: PlanSpec[] }) {
  const m = useMutation();
  return (
    <section className="mt-6" aria-label="Payments">
      <h2 className="mb-3 text-sm font-semibold">Payments</h2>
      {m.error ? (
        <div className="mb-3">
          <Notice tone="bad">{m.error}</Notice>
        </div>
      ) : null}
      <Table head={['Started', 'Plan', '>Amount', 'Status', '']}>
        {orders.map((o) => (
          <tr key={o.id}>
            <td className="td">
              <LocalTime iso={o.createdAt} />
            </td>
            <td className="td">{plans.find((p) => p.name === o.plan)?.label ?? o.plan}</td>
            <td className="td text-right tabular-nums">{formatMoney(o.amountMinor, o.currency)}</td>
            <td className="td">
              <Badge tone={statusTone(o.status)}>{STATUS[o.status]}</Badge>
              {o.failure ? (
                <span className="mt-1 block text-xs text-muted">{o.failure}</span>
              ) : null}
            </td>
            <td className="td text-right">
              {o.status === 'PENDING' ? (
                <button
                  className="btn"
                  disabled={m.busy}
                  onClick={() => void m.run('POST', `/billing/orders/${o.id}/check`)}
                >
                  Check now
                </button>
              ) : null}
            </td>
          </tr>
        ))}
      </Table>
    </section>
  );
}
