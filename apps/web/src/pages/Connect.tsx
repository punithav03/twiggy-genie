import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { api, errorMessage } from '../lib/api';

interface TokenRow { id: string; label: string; createdAt: string; expiresAt: string; lastUsedAt: string | null }

export function Connect() {
  const mcpUrl = `${window.location.origin}/mcp`;
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [label, setLabel] = useState('Claude Desktop');
  const [fresh, setFresh] = useState<{ label: string; token: string } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const load = () => api<{ tokens: TokenRow[] }>('/tokens').then((r) => setTokens(r.tokens)).catch((e) => setError(errorMessage(e)));
  useEffect(() => { void load(); }, []);

  const copy = async (text: string, what: string) => { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500); };
  const create = async () => {
    setError('');
    try { const r = await api<{ token: string; label: string }>('/tokens', { body: { label } }); setFresh(r); await load(); } catch (e) { setError(errorMessage(e)); }
  };
  const revoke = async (id: string) => { await api(`/tokens/${id}`, { method: 'DELETE' }); if (fresh) setFresh(null); await load(); };

  return (
    <main className="page">
      <h1 className="page-title">Connect your AI apps</h1>
      <p className="muted lead-s">Order from Claude, Cursor or any MCP client with the same safety rules as Genie. Your diet and allergies always apply, and nothing is ordered without a preview you approve.</p>

      <section className="card wide-card">
        <h2 className="card-title"><Icon name="plug" />Your MCP server</h2>
        <div className="copy-row"><code>{mcpUrl}</code><button className="btn ghost sm" type="button" onClick={() => copy(mcpUrl, 'url')}><Icon name="copy" />{copied === 'url' ? 'Copied' : 'Copy'}</button></div>

        <h2 className="card-title">Access tokens</h2>
        <div className="copy-row">
          <label className="sr" htmlFor="tok-label">Token name</label>
          <input id="tok-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
          <button className="btn primary sm" type="button" onClick={create}>Create token</button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {fresh && (
          <div className="token-once" role="status">
            <p><b>{fresh.label}</b>: copy this token now. It will not be shown again.</p>
            <div className="copy-row"><code className="secret">{fresh.token}</code><button className="btn ghost sm" type="button" onClick={() => copy(fresh.token, 'token')}><Icon name="copy" />{copied === 'token' ? 'Copied' : 'Copy'}</button></div>
          </div>
        )}
        <ul className="token-list">
          {tokens.length === 0 && <li className="muted">No tokens yet.</li>}
          {tokens.map((t) => (
            <li key={t.id}><div><b>{t.label}</b><span className="muted small">Created {new Date(t.createdAt).toLocaleDateString()} · {t.lastUsedAt ? `last used ${new Date(t.lastUsedAt).toLocaleString()}` : 'never used'}</span></div>
              <button className="btn ghost sm" type="button" onClick={() => revoke(t.id)}><Icon name="trash" />Revoke</button></li>
          ))}
        </ul>
      </section>

      <section className="card wide-card setup">
        <h2 className="card-title">Set up</h2>
        <details open><summary>Claude Desktop, claude.ai or Cursor</summary><p>Add a remote MCP server with the URL above. Under request headers add <code>Authorization</code> with the value <code>Bearer</code> followed by your token.</p></details>
        <details><summary>MCP Inspector</summary><p>Run <code>npx @modelcontextprotocol/inspector</code>, add a Streamable HTTP server with the URL above, and add the <code>Authorization: Bearer …</code> header in the server's settings.</p></details>
        <details><summary>What an AI app can do</summary><p>Search restaurants and menus, manage your cart, preview an order, place it only after you approve the preview, and track or cancel it. Dishes that break your diet or allergies are never offered.</p></details>
      </section>
    </main>
  );
}
