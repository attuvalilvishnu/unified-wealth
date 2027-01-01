'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatCurrency, formatShortDate, inView } from '@/utils/format';
import styles from './AccountDocumentsModal.module.css';

/**
 * A broker added by hand (a group plan such as Manulife's): each account's latest statement,
 * every statement the accounts were updated from, and the receipts and screenshots saved, each
 * with what it counts as. Loaded when opened.
 */
export function AccountDocumentsModal({
  open,
  onClose,
  brokerage,
  brokerageLabel = brokerage,
  onUploadStatements,
  onUploadReceipts,
  // Changed to load the lists again (after an upload)
  reloadKey = 0,
  fxRate = null,
}) {
  const { displayCurrency } = usePreferences();
  // Statements are in Canadian dollars: shown in US dollars with the page in USD
  const cad = (amount) => {
    const shown = inView(amount, 'CAD', displayCurrency, fxRate?.rate);
    return formatCurrency(shown.amount, shown.currency);
  };
  const [state, setState] = useState({ key: null, data: null, error: '' });
  const key = open ? `${brokerage}|${reloadKey}` : null;

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    fetch(`/api/accounts/documents?brokerage=${encodeURIComponent(brokerage)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load the documents.');
        if (!cancelled) setState({ key, data, error: '' });
      })
      .catch((err) => !cancelled && setState({ key, data: null, error: err.message }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loaded = state.key === key ? state : { data: null, error: '' };
  const { data, error } = loaded;
  // The newest statement of each plan is the one its account holds
  const latestOf = new Set();
  const seen = new Set();
  for (const item of data?.statements || []) {
    if (seen.has(item.statement.plan)) continue;
    seen.add(item.statement.plan);
    latestOf.add(item.id);
  }

  return (
    <Modal open={open} onClose={onClose} title={`${brokerageLabel} statements & documents`}>
      <div className={styles.wrap}>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.actions}>
          {onUploadStatements && (
            <Button variant="primary" size="sm" onClick={onUploadStatements}>
              <Upload size={14} aria-hidden="true" /> Upload statements
            </Button>
          )}
          {onUploadReceipts ? (
            <Button variant="secondary" size="sm" onClick={onUploadReceipts}>
              Upload receipts or screenshots
            </Button>
          ) : (
            <Link href="/accounts?action=cra" className={styles.actionLink}>
              Upload receipts or screenshots
            </Link>
          )}
        </div>
        {!data && !error && <p className={styles.muted}>Loading…</p>}

        {data && (
          <>
            {data.comparison?.length > 0 && (
              <section aria-labelledby="docs-compare">
                <h3 id="docs-compare">Put in, value and gain</h3>
                <div className={styles.tableWrap}>
                  <table className={`${styles.table} tabular-nums`}>
                    <thead>
                      <tr>
                        <th scope="col">Account</th>
                        <th scope="col">Put in</th>
                        <th scope="col">Statement</th>
                        <th scope="col">Latest</th>
                        <th scope="col">Gain</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.comparison.map((row) => (
                        <tr key={row.key}>
                          <th scope="row">{row.label}</th>
                          <td>
                            {row.parts.length > 1 && (
                              <span className={styles.muted}>
                                {row.parts.map((p) => cad(p.amount)).join(' + ')}{' '}
                                =
                              </span>
                            )}
                            <strong>
                              {row.parts.length ? cad(row.putIn) : '—'}
                            </strong>
                          </td>
                          <td>
                            {row.statement ? (
                              <>
                                <strong>{cad(row.statement.value)}</strong>
                                <span className={styles.muted}>
                                  {statementDate(row.statement.asOf)}
                                  {row.statement.rateText ? ` · ${row.statement.rateText}` : ''}
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            {row.latest ? (
                              <>
                                <strong>{cad(row.latest.value)}</strong>
                                <span className={styles.muted}>
                                  {statementDate(row.latest.asOf)}, from the app
                                </span>
                              </>
                            ) : (
                              <span className={styles.muted}>Not entered</span>
                            )}
                          </td>
                          <td>
                            {row.latest ? (
                              <strong
                                className={row.latest.gain >= 0 ? styles.gainPos : styles.gainNeg}
                              >
                                {row.latest.gain >= 0 ? '+' : '−'}
                                {cad(Math.abs(row.latest.gain))} (
                                {row.latest.pct >= 0 ? '+' : '−'}
                                {Math.abs(row.latest.pct).toFixed(1)}%)
                              </strong>
                            ) : (
                              <span className={styles.muted}>—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={styles.muted}>
                  Put in: your saved receipts and screenshots. Gain: the latest value less what went
                  in, not final until the next statement. Enter a latest value with “Update value
                  from the plan’s app” on the account’s page.
                </p>
              </section>
            )}

            <section aria-labelledby="docs-latest">
              <h3 id="docs-latest">Accounts</h3>
              {data.latest.length === 0 ? (
                <p className={styles.muted}>No plan accounts yet.</p>
              ) : (
                <ul className={styles.list}>
                  {data.latest.map((item) => (
                    <li key={item.accountId}>
                      <div>
                        <Link href={`/accounts/${encodeURIComponent(item.accountId)}`}>
                          {item.name}
                        </Link>
                        <span className={styles.muted}>
                          {item.asOf
                            ? `Latest statement of ${statementDate(item.asOf)}`
                            : 'Balance added by hand, no statement yet'}
                        </span>
                        {item.expected?.length > 0 && (
                          <span className={styles.expected}>
                            Still to come:{' '}
                            {item.expected.map((day) => `${statementDate(day)}`).join(', ')}{' '}
                            {item.expected.length === 1 ? 'statement' : 'statements'}. Until then
                            the value and what went in are as of {statementDate(item.asOf)}, not
                            final.
                          </span>
                        )}
                      </div>
                      <strong className="tabular-nums">{cad(item.value)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="docs-statements">
              <h3 id="docs-statements">Statements</h3>
              {data.statements.length === 0 ? (
                <p className={styles.muted}>
                  None yet. Add → Import a brokerage statement reads them.
                </p>
              ) : (
                <ul className={styles.list}>
                  {data.statements.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.statement.label} statement</strong>
                        <span className={styles.muted}>
                          {cad(item.statement.value)}
                          {item.statement.asOf
                            ? ` as of ${statementDate(item.statement.asOf)}`
                            : ''}
                          {item.createdAt ? ` · uploaded ${formatShortDate(item.createdAt)}` : ''}
                        </span>
                      </div>
                      {latestOf.has(item.id) ? (
                        <Badge tone="emerald">Latest</Badge>
                      ) : (
                        <Badge tone="neutral">Replaced</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="docs-receipts">
              <h3 id="docs-receipts">Receipts and screenshots</h3>
              {data.documents.length === 0 ? (
                <p className={styles.muted}>None yet.</p>
              ) : (
                <ul className={styles.list}>
                  {data.documents.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.name}</strong>
                        <span className={styles.muted}>
                          {item.covers}
                          {item.createdAt ? ` · uploaded ${formatShortDate(item.createdAt)}` : ''}
                        </span>
                      </div>
                      {item.fromScreenshot ? (
                        <Badge tone="amber">Not verified</Badge>
                      ) : (
                        <Badge tone="emerald">Receipt</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {data.documents.some((item) => item.fromScreenshot) && (
                <p className={styles.muted}>
                  A screenshot is not proof for the CRA: upload the tax receipt for those amounts.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
