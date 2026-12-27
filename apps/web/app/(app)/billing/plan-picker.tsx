'use client';

import { useState } from 'react';
import { Notice } from '@/components/ui';
import { useMutation } from '@/components/form';
import type { PaymentProviders, PlanSpec } from '@/lib/types';

type Provider = PaymentProviders['providers'][number];

const fmt = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString('en-GB'));

/** What this provider would charge for a month of the plan, or null when the plan has no price in its currency. */
const priceWith = (plan: PlanSpec, provider: Provider): string | null => {
  const price = provider.currency === 'USD' ? plan.priceUsdPerMonth : plan.priceEtbPerMonth;
  if (!price) return null;
  return provider.currency === 'USD' ? `$${fmt(price)}` : `${fmt(price)} birr`;
};

export function PlanPicker({
  current,
  plans,
  canChange,
  payWith,
  mustPay,
}: {
  current: PlanSpec['name'];
  plans: PlanSpec[];
  canChange: boolean;
  payWith: Provider[];
  /** A payment provider is connected, so a bigger plan is bought; plans come smallest first. */
  mustPay: boolean;
}) {
  const m = useMutation();
  const [leaving, setLeaving] = useState(false);
  const rank = plans.findIndex((p) => p.name === current);

  async function buy(plan: PlanSpec, provider: Provider) {
    const started = await m.run<{ checkoutUrl: string }>(
      'POST',
      '/billing/checkout',
      { plan: plan.name, provider: provider.id },
      { refresh: false },
    );
    if (!started.ok || !started.data) return;
    setLeaving(true);
    window.location.assign(started.data.checkoutUrl);
  }

  return (
    <section aria-label="Plans">
      <h2 className="mb-3 text-sm font-semibold">Plans</h2>
      {m.error ? (
        <div className="mb-3">
          <Notice tone="bad">{m.error}</Notice>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {plans.map((p, i) => (
          <div key={p.name} className={`card p-4 ${p.name === current ? 'border-brand' : ''}`}>
            <div className="flex items-baseline justify-between">
              <h3 className="font-semibold">{p.label}</h3>
              <span className="text-sm text-muted">
                {p.priceUsdPerMonth === null
                  ? 'Custom'
                  : p.priceUsdPerMonth === 0
                    ? 'Free'
                    : `$${p.priceUsdPerMonth}/month`}
              </span>
            </div>
            <ul className="mt-3 space-y-1 text-sm text-muted">
              <li>{fmt(p.limits.members)} team members</li>
              <li>{fmt(p.limits.sources)} job sources</li>
              <li>{fmt(p.limits.applications)} applications a month</li>
              <li>{fmt(p.limits.aiGenerations)} AI documents a month</li>
            </ul>
            {p.name === current ? (
              <p className="mt-3 text-sm font-medium text-brand">Your plan</p>
            ) : mustPay && i > rank ? (
              canChange && (
                <Buy
                  plan={p}
                  payWith={payWith}
                  disabled={m.busy || leaving}
                  onBuy={(provider) => void buy(p, provider)}
                />
              )
            ) : (
              <button
                className="btn mt-3 w-full"
                disabled={!canChange || m.busy}
                onClick={() => {
                  if (window.confirm(`Change the plan to ${p.label}?`))
                    void m.run('PUT', '/billing/plan', { plan: p.name });
                }}
              >
                Switch to {p.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** One button for each way of paying that has a price for this plan. */
function Buy({
  plan,
  payWith,
  disabled,
  onBuy,
}: {
  plan: PlanSpec;
  payWith: Provider[];
  disabled: boolean;
  onBuy: (provider: Provider) => void;
}) {
  const ways = payWith.flatMap((provider) => {
    const price = priceWith(plan, provider);
    return price ? [{ provider, price }] : [];
  });
  if (ways.length === 0) {
    return <p className="mt-3 text-sm text-muted">Not sold online.</p>;
  }
  return (
    <div className="mt-3 space-y-2">
      {ways.map(({ provider, price }) => (
        <button
          key={provider.id}
          className="btn w-full"
          disabled={disabled}
          onClick={() => onBuy(provider)}
        >
          Buy {plan.label} for {price}
          <span className="block text-xs text-muted">{provider.label}, one month</span>
        </button>
      ))}
    </div>
  );
}
