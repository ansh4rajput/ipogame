'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Me, useAuth } from '@/lib/auth';
import { Button, ErrorBox, Field, Input } from '@/components/ui';

type LoginResp = { accessToken: string; user: Me } | { mfaRequired: true; mfaToken: string };

export default function LoginPage() {
  const { signIn } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const done = (r: { accessToken: string; user: Me }) => {
    signIn(r.accessToken, r.user);
    router.replace('/');
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) {
        done(await api<{ accessToken: string; user: Me }>('/auth/mfa/verify', { body: { mfaToken, code } }));
      } else {
        const r = await api<LoginResp>('/auth/login', { body: { email, password } });
        if ('mfaRequired' in r) setMfaToken(r.mfaToken);
        else done(r);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-teal">IPO Management</div>
          <h1 className="mt-1 text-xl font-semibold text-navy">{mfaToken ? 'Verification code' : 'Employee sign in'}</h1>
          <p className="mt-1 text-sm text-muted">{mfaToken ? 'Enter the 6-digit code from your authenticator app.' : 'Use the email and password issued by your Super Admin.'}</p>
        </div>
        <div className="space-y-3">
          {mfaToken ? (
            <Field label="6-digit code">
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
            </Field>
          ) : (
            <>
              <Field label="Email">
                <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
              </Field>
              <Field label="Password">
                <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </Field>
            </>
          )}
          <ErrorBox error={error} />
          <Button type="submit" loading={busy} className="w-full">
            {mfaToken ? 'Verify' : 'Sign in'}
          </Button>
          {mfaToken && (
            <button type="button" className="w-full text-xs text-muted hover:text-primary" onClick={() => { setMfaToken(null); setCode(''); }}>
              Use a different account
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
