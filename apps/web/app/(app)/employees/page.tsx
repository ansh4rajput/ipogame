'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api, Paged } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { fmtDate, label } from '@/lib/format';
import { Button, Card, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Select, Status } from '@/components/ui';

interface U { id: string; email: string; name: string; role: string; status: string; mfaEnabled: boolean; canViewFinance: boolean; canEnterFinance: boolean; lastLoginAt: string | null; assignedAccounts: number }

export default function EmployeesPage() {
  const { data, error, loading, reload } = useApi<U[]>('/users');
  const [create, setCreate] = useState(false);
  const [edit, setEdit] = useState<U | null>(null);
  const [assign, setAssign] = useState<U | null>(null);
  if (loading && !data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="Employees" subtitle="Super Admin and Account Managers. Deactivating an employee ends their sessions immediately." actions={<Button onClick={() => setCreate(true)}><Plus size={14} /> Add employee</Button>} />
      <ErrorBox error={error} />
      <Card pad={false}>
        <table className="tbl">
          <thead><tr><th>Employee</th><th>Role</th><th>Status</th><th className="num">Assigned accounts</th><th>Finance access</th><th>MFA</th><th>Last sign-in</th><th></th></tr></thead>
          <tbody>{data?.map((u) => (
            <tr key={u.id}>
              <td className="font-medium">{u.name}<div className="text-[11px] font-normal text-muted">{u.email}</div></td>
              <td>{label(u.role)}</td>
              <td><Status value={u.status} /></td>
              <td className="num">{u.assignedAccounts}</td>
              <td className="text-xs">{u.role === 'SUPER_ADMIN' ? 'Full' : u.canEnterFinance ? 'View + enter' : u.canViewFinance ? 'View' : 'None'}</td>
              <td>{u.mfaEnabled ? <Status value="ACTIVE" text="On" /> : <Status value="PENDING" text="Off" />}</td>
              <td className="text-xs">{fmtDate(u.lastLoginAt, true)}</td>
              <td className="whitespace-nowrap"><Button size="sm" variant="ghost" onClick={() => setEdit(u)}>Edit</Button>{u.role === 'ACCOUNT_MANAGER' && u.status === 'ACTIVE' && <Button size="sm" variant="ghost" onClick={() => setAssign(u)}>Assign accounts</Button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      {create && <EmpModal onClose={() => setCreate(false)} onDone={() => { setCreate(false); reload(); }} />}
      {edit && <EmpModal user={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {assign && <AssignModal user={assign} onClose={() => setAssign(null)} onDone={() => { setAssign(null); reload(); }} />}
    </div>
  );
}

function EmpModal({ user, onClose, onDone }: { user?: U; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? 'ACCOUNT_MANAGER', status: user?.status ?? 'ACTIVE', canViewFinance: user?.canViewFinance ?? false, canEnterFinance: user?.canEnterFinance ?? false, password: '', resetMfa: false });
  const [error, setError] = useState<string | null>(null);
  async function save() {
    try {
      if (user) await api(`/users/${user.id}`, { method: 'PATCH', body: { name: f.name, role: f.role, status: f.status, canViewFinance: f.canViewFinance, canEnterFinance: f.canEnterFinance, resetPassword: f.password || undefined, resetMfa: f.resetMfa || undefined } });
      else await api('/users', { body: { name: f.name, email: f.email, role: f.role, temporaryPassword: f.password, canViewFinance: f.canViewFinance, canEnterFinance: f.canEnterFinance } });
      onDone();
    } catch (e) {
      const ae = e as { message: string; errors?: { message?: string }[] };
      setError(ae.errors?.map((x) => x.message).join('; ') || ae.message);
    }
  }
  return (
    <Modal open onClose={onClose} title={user ? `Edit ${user.name}` : 'Add employee'}>
      <div className="space-y-3">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!user && <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} options={[{ value: 'ACCOUNT_MANAGER', label: 'Account Manager' }, { value: 'SUPER_ADMIN', label: 'Super Admin' }]} /></Field>
          {user && <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} /></Field>}
        </div>
        {f.role === 'ACCOUNT_MANAGER' && (
          <div className="space-y-1 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.canViewFinance} onChange={(e) => setF({ ...f, canViewFinance: e.target.checked, canEnterFinance: e.target.checked && f.canEnterFinance })} /> May view financial records of assigned accounts</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.canEnterFinance} disabled={!f.canViewFinance} onChange={(e) => setF({ ...f, canEnterFinance: e.target.checked })} /> May enter financial transactions</label>
          </div>
        )}
        <Field label={user ? 'Reset password (optional)' : 'Temporary password'} hint="At least 10 characters with upper case, lower case and a number. Share it securely; ask them to change it."><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        {user?.mfaEnabled && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.resetMfa} onChange={(e) => setF({ ...f, resetMfa: e.target.checked })} /> Reset MFA (lost phone)</label>}
        {user && <Notice>Changing role or status, or resetting password/MFA, signs this employee out everywhere.</Notice>}
        <ErrorBox error={error} />
        <div className="flex justify-end"><Button onClick={save}>Save</Button></div>
      </div>
    </Modal>
  );
}

function AssignModal({ user, onClose, onDone }: { user: U; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<number | null>(null);
  const dq = useDebounced(q);
  const { data } = useApi<Paged<{ id: string; code: string; fullName: string; assignedManager: { name: string } | null }>>('/accounts', { q: dq, pageSize: 100 });
  return (
    <Modal open wide onClose={result !== null ? onDone : onClose} title={`Assign accounts to ${user.name}`}>
      {result !== null ? (
        <div className="space-y-3"><Notice tone="ok">{result} account(s) assigned.</Notice><div className="flex justify-end"><Button onClick={onDone}>Done</Button></div></div>
      ) : (
        <div className="space-y-3">
          <Input placeholder="Search accounts" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-80 overflow-y-auto rounded border border-line">
            <table className="tbl"><tbody>{data?.items.map((a) => (
              <tr key={a.id}><td><input type="checkbox" checked={sel.has(a.id)} onChange={() => { const n = new Set(sel); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); setSel(n); }} /></td><td>{a.fullName}<div className="text-[11px] text-muted">{a.code}</div></td><td className="text-xs text-muted">Now: {a.assignedManager?.name ?? 'Unassigned'}</td></tr>
            ))}</tbody></table>
          </div>
          <div className="flex justify-end"><Button disabled={!sel.size} onClick={() => api<{ assigned: number }>(`/users/${user.id}/account-assignments`, { body: { investorIds: [...sel] } }).then((r) => setResult(r.assigned))}>Assign {sel.size}</Button></div>
        </div>
      )}
    </Modal>
  );
}
