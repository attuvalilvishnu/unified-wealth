'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Lock, MessageSquare, PieChart, Search, Send } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PortfolioRingChart } from '@/components/charts/PortfolioRingChart';
import styles from './MessagesClient.module.css';

function formatMsgTime(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('en-CA', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getInitials(name = '') {
  return (
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'U'
  );
}

export function MessagesClient() {
  const [users, setUsers] = useState([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [activePeerId, setActivePeerId] = useState('');
  const [messages, setMessages] = useState([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSample, setIsSample] = useState(false);

  const [portfolioByUser, setPortfolioByUser] = useState({});
  const [pieView, setPieView] = useState('holdings'); // 'holdings' | 'sector' | 'asset'
  const [mobilePane, setMobilePane] = useState('chat'); // 'people' | 'chat' | 'portfolio'
  const chatEndRef = useRef(null);

  const loadThread = useCallback(async (peerId = '') => {
    try {
      const qs = peerId ? `?peerId=${encodeURIComponent(peerId)}` : '';
      const res = await fetch(`/api/messages${qs}`);
      if (!res.ok) return;
      const data = await res.json();
      setIsSample(Boolean(data.isSample));
      setCurrentUserId(data.currentUserId || '');
      setUsers(Array.isArray(data.users) ? data.users : []);
      const resolvedPeer = peerId || data.activePeerId || data.users?.[0]?.id || '';
      setActivePeerId(resolvedPeer);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch {
      // Ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/messages')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setIsSample(Boolean(data.isSample));
        setCurrentUserId(data.currentUserId || '');
        setUsers(Array.isArray(data.users) ? data.users : []);
        const resolvedPeer = data.activePeerId || data.users?.[0]?.id || '';
        setActivePeerId(resolvedPeer);
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll active conversation every 12s while open
  useEffect(() => {
    if (!activePeerId || isSample) return undefined;
    const timer = window.setInterval(() => {
      loadThread(activePeerId);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [activePeerId, isSample, loadThread]);

  // Load selected peer's percentage-only portfolio
  useEffect(() => {
    if (!activePeerId || portfolioByUser[activePeerId]) {
      return undefined;
    }
    let cancelled = false;
    fetch(`/api/community/portfolio?userId=${encodeURIComponent(activePeerId)}`)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { shareEnabled: true, error: json?.error || `Failed to load allocation (${res.status}).` };
        }
        return json;
      })
      .then((data) => {
        if (!cancelled) {
          setPortfolioByUser((prev) => ({
            ...prev,
            [activePeerId]: data || { shareEnabled: true, error: 'Could not load allocation.' },
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPortfolioByUser((prev) => ({
            ...prev,
            [activePeerId]: { shareEnabled: true, error: 'Could not load allocation.' },
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activePeerId, portfolioByUser]);

  const peerPortfolio = activePeerId ? portfolioByUser[activePeerId] || null : null;
  const portfolioLoading = Boolean(activePeerId && !portfolioByUser[activePeerId]);

  const pieChartData = useMemo(() => {
    const p = peerPortfolio?.portfolio;
    if (!p) return [];
    if (pieView === 'sector' && p.bySector?.length > 0) {
      return p.bySector.map((s) => ({ label: s.label, pct: s.pct }));
    }
    if (pieView === 'asset' && p.byAssetClass?.length > 0) {
      return p.byAssetClass.map((a) => ({ label: a.label, pct: a.pct }));
    }
    return (p.holdings || []).map((h) => ({
      label: h.ticker,
      ticker: h.ticker,
      assetType: h.assetType,
      securityName: h.securityName,
      pct: h.weightPct,
    }));
  }, [peerPortfolio, pieView]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const activePeer = useMemo(
    () => users.find((u) => u.id === activePeerId) || null,
    [users, activePeerId]
  );

  const otherUsers = useMemo(
    () => (currentUserId ? users.filter((u) => u.id !== currentUserId) : users),
    [users, currentUserId]
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return otherUsers;
    return otherUsers.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        (u.maskedEmail || '').toLowerCase().includes(q)
    );
  }, [otherUsers, search]);

  const handleSelectPeer = (peerId) => {
    setActivePeerId(peerId);
    setErrorMsg('');
    loadThread(peerId);
    setMobilePane('chat');
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activePeerId) return;
    setErrorMsg('');

    if (isSample) {
      setMessages((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}`,
          senderId: currentUserId,
          recipientId: activePeerId,
          body: text,
          createdAt: new Date().toISOString(),
        },
      ]);
      setDraft('');
      return;
    }

    setSending(true);
    try {
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: activePeerId, body: text }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not send message.');
        return;
      }
      setMessages((prev) => [...prev, data.message]);
      setDraft('');
      loadThread(activePeerId);
    } catch {
      setErrorMsg('Network error sending message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Community</h1>
          <p className={styles.subtitle}>
            Message other UnifiedWealth investors and compare portfolio allocations (% only — dollar
            amounts are never shared).
          </p>
        </div>

        <div className={styles.mobileTabs} role="tablist" aria-label="Mobile message sections">
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${
              mobilePane === 'people' ? styles.mobileTabBtnActive : ''
            }`}
            onClick={() => setMobilePane('people')}
          >
            Users ({users.length})
          </button>
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${
              mobilePane === 'chat' ? styles.mobileTabBtnActive : ''
            }`}
            onClick={() => setMobilePane('chat')}
          >
            Chat
          </button>
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${
              mobilePane === 'portfolio' ? styles.mobileTabBtnActive : ''
            }`}
            onClick={() => setMobilePane('portfolio')}
          >
            Portfolio %
          </button>
        </div>
      </header>

      <div className={styles.layout}>
        {/* Pane 1: Users */}
        <section
          aria-label="Users list"
          className={`${styles.panel} ${mobilePane !== 'people' ? styles.hideOnMobile : ''}`}
        >
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Investors ({otherUsers.length})</h2>
          </div>
          <div className={styles.searchWrap}>
            <Search size={14} className={styles.searchIcon} />
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search users..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search users"
            />
          </div>
          <div className={styles.userList}>
            {loading ? (
              <div className={styles.inlineLoader} role="status" aria-label="Loading users">
                <Loader2 size={20} className={styles.spinIcon} />
                <span>Loading community…</span>
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className={styles.emptyState}>No other users found yet.</div>
            ) : (
              filteredUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`${styles.userItem} ${
                    u.id === activePeerId ? styles.userItemActive : ''
                  }`}
                  onClick={() => handleSelectPeer(u.id)}
                >
                  <span className={styles.avatar}>{getInitials(u.displayName)}</span>
                  <div className={styles.userMeta}>
                    <div className={styles.userNameRow}>
                      <span className={styles.userName}>{u.displayName}</span>
                      {u.unreadCount > 0 && (
                        <span className={styles.unreadBadge}>{u.unreadCount}</span>
                      )}
                    </div>
                    <span className={styles.userSub}>
                      {u.lastMessage || u.maskedEmail || 'UnifiedWealth Member'}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </section>

        {/* Pane 2: Direct Messages */}
        <section
          aria-label="Direct messages"
          className={`${styles.panel} ${mobilePane !== 'chat' ? styles.hideOnMobile : ''}`}
        >
          <div className={styles.panelHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <MessageSquare size={15} />
              <h2 className={styles.panelTitle}>
                {activePeer ? activePeer.displayName : 'Select a user'}
              </h2>
            </div>
            {activePeer && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {activePeer.maskedEmail && (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {activePeer.maskedEmail}
                  </span>
                )}
                <button
                  type="button"
                  className={styles.mobileTabBtn}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    padding: '4px 9px',
                    fontSize: 11.5,
                  }}
                  onClick={() => setMobilePane('portfolio')}
                >
                  Allocation %
                </button>
              </div>
            )}
          </div>

          <div className={styles.chatMessages}>
            {!activePeer ? (
              <div className={styles.emptyState}>
                Choose an investor from the left to start messaging.
              </div>
            ) : messages.length === 0 ? (
              <div className={styles.emptyState}>
                No messages with {activePeer.displayName} yet. Say hello!
              </div>
            ) : (
              messages.map((m) => {
                const mine = m.senderId === currentUserId;
                return (
                  <div
                    key={m.id}
                    className={`${styles.msgRow} ${mine ? styles.msgMine : styles.msgTheirs}`}
                  >
                    <div
                      className={`${styles.msgBubble} ${
                        mine ? styles.msgBubbleMine : styles.msgBubbleTheirs
                      }`}
                    >
                      {m.body}
                    </div>
                    <span className={styles.msgTime}>{formatMsgTime(m.createdAt)}</span>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          {errorMsg && (
            <p style={{ margin: '0 14px 8px', fontSize: 12, color: 'var(--accent-red)' }}>
              {errorMsg}
            </p>
          )}

          <form className={styles.chatForm} onSubmit={handleSend}>
            <input
              type="text"
              className={styles.chatInput}
              placeholder={
                activePeer ? `Message ${activePeer.displayName}…` : 'Select a user first'
              }
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!activePeer || sending}
              maxLength={2000}
              aria-label="Message input"
            />
            <Button type="submit" variant="primary" disabled={!activePeer || !draft.trim() || sending}>
              <Send size={14} />
              <span>Send</span>
            </Button>
          </form>
        </section>

        {/* Pane 3: Peer Percentage-Only Portfolio */}
        <section
          aria-label="Peer portfolio allocation"
          className={`${styles.panel} ${mobilePane !== 'portfolio' ? styles.hideOnMobile : ''}`}
        >
          <div className={styles.panelHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <PieChart size={15} />
              <h2 className={styles.panelTitle}>
                {activePeer ? `${activePeer.displayName}'s Allocation` : 'Portfolio %'}
              </h2>
            </div>
            <Badge tone="emerald">
              <Lock size={11} style={{ marginRight: 4 }} />% Only
            </Badge>
          </div>

          <div className={styles.portfolioBody}>
            {!activePeer ? (
              <div className={styles.emptyState}>Select a user to view their allocation %.</div>
            ) : portfolioLoading ? (
              <div className={styles.inlineLoader} role="status" aria-label="Loading allocation">
                <Loader2 size={22} className={styles.spinIcon} />
                <span>Loading allocation…</span>
              </div>
            ) : peerPortfolio?.error ? (
              <div className={styles.emptyState}>
                <p style={{ margin: '0 0 10px' }}>{peerPortfolio.error}</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setPortfolioByUser((prev) => {
                      const next = { ...prev };
                      delete next[activePeerId];
                      return next;
                    })
                  }
                >
                  Retry
                </Button>
              </div>
            ) : !peerPortfolio?.shareEnabled ? (
              <div className={styles.emptyState}>
                {activePeer.displayName} has disabled portfolio allocation sharing in Settings.
              </div>
            ) : !peerPortfolio?.portfolio || peerPortfolio.portfolio.holdings.length === 0 ? (
              <div className={styles.emptyState}>No holdings recorded yet.</div>
            ) : (
              <>
                {(peerPortfolio.portfolio.allTimeReturnPct !== null &&
                  peerPortfolio.portfolio.allTimeReturnPct !== undefined) ||
                (peerPortfolio.portfolio.dividendYieldPct !== null &&
                  peerPortfolio.portfolio.dividendYieldPct !== undefined) ? (
                  <div className={styles.metricsRow}>
                    <div className={styles.metricCard}>
                      <span className={styles.metricLabel}>All-Time Return</span>
                      <span
                        className={`${styles.metricValue} tabular-nums ${
                          peerPortfolio.portfolio.allTimeReturnPct === null ||
                          peerPortfolio.portfolio.allTimeReturnPct === undefined
                            ? ''
                            : peerPortfolio.portfolio.allTimeReturnPct >= 0
                              ? styles.positive
                              : styles.negative
                        }`}
                      >
                        {peerPortfolio.portfolio.allTimeReturnPct !== null &&
                        peerPortfolio.portfolio.allTimeReturnPct !== undefined
                          ? `${peerPortfolio.portfolio.allTimeReturnPct >= 0 ? '+' : ''}${peerPortfolio.portfolio.allTimeReturnPct.toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                    <div className={styles.metricCard}>
                      <span className={styles.metricLabel}>Est. Div. Yield</span>
                      <span className={`${styles.metricValue} tabular-nums`}>
                        {peerPortfolio.portfolio.dividendYieldPct !== null &&
                        peerPortfolio.portfolio.dividendYieldPct !== undefined
                          ? `${peerPortfolio.portfolio.dividendYieldPct.toFixed(2)}%`
                          : '—'}
                      </span>
                    </div>
                  </div>
                ) : null}

                {pieChartData.length > 0 && (
                  <div className={styles.pieCard}>
                    <div className={styles.pieHeader}>
                      <span className={styles.allocHeading}>Allocation Chart</span>
                      <div className={styles.pieTabs} role="tablist" aria-label="Pie chart breakdown">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={pieView === 'holdings'}
                          className={`${styles.pieTab} ${
                            pieView === 'holdings' ? styles.pieTabActive : ''
                          }`}
                          onClick={() => setPieView('holdings')}
                        >
                          Holdings
                        </button>
                        {peerPortfolio.portfolio.bySector.length > 0 && (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={pieView === 'sector'}
                            className={`${styles.pieTab} ${
                              pieView === 'sector' ? styles.pieTabActive : ''
                            }`}
                            onClick={() => setPieView('sector')}
                          >
                            Sectors
                          </button>
                        )}
                        {peerPortfolio.portfolio.byAssetClass.length > 0 && (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={pieView === 'asset'}
                            className={`${styles.pieTab} ${
                              pieView === 'asset' ? styles.pieTabActive : ''
                            }`}
                            onClick={() => setPieView('asset')}
                          >
                            Asset Mix
                          </button>
                        )}
                      </div>
                    </div>
                    <PortfolioRingChart
                      items={pieChartData}
                      centerTitle={`${peerPortfolio.portfolio.totalSymbols}`}
                      centerSubtitle={
                        pieView === 'sector'
                          ? 'Sectors'
                          : pieView === 'asset'
                            ? 'Asset Mix'
                            : 'Symbols'
                      }
                      showInstrumentLogos={pieView === 'holdings'}
                      showFloatingPills={false}
                      ariaLabel={`${activePeer.displayName} ${pieView} allocation ring chart`}
                    />
                  </div>
                )}

                {peerPortfolio.portfolio.byAssetClass.length > 0 && (
                  <div className={styles.allocGroup}>
                    <span className={styles.allocHeading}>Asset Mix</span>
                    <div className={styles.pillRow}>
                      {peerPortfolio.portfolio.byAssetClass.map((a) => (
                        <span key={a.label} className={`${styles.allocPill} tabular-nums`}>
                          {a.label}: <strong>{a.pct.toFixed(1)}%</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {peerPortfolio.portfolio.bySector.length > 0 && (
                  <div className={styles.allocGroup}>
                    <span className={styles.allocHeading}>Top Sectors</span>
                    <div className={styles.pillRow}>
                      {peerPortfolio.portfolio.bySector.slice(0, 5).map((s) => (
                        <span key={s.label} className={`${styles.allocPill} tabular-nums`}>
                          {s.label}: <strong>{s.pct.toFixed(1)}%</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className={styles.allocGroup}>
                  <span className={styles.allocHeading}>
                    Holdings Weight ({peerPortfolio.portfolio.totalSymbols} symbols)
                  </span>
                  <div>
                    {peerPortfolio.portfolio.holdings.map((h) => (
                      <div key={h.ticker} className={styles.holdingRow}>
                        <div className={styles.holdingLeft}>
                          <InstrumentLogo
                            symbol={h.ticker}
                            assetType={h.assetType}
                            securityName={h.securityName}
                            size={26}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div className={styles.holdingTicker}>{h.ticker}</div>
                            <div className={styles.holdingName}>{h.securityName}</div>
                            {(h.returnPct !== null && h.returnPct !== undefined) ||
                            (h.dividendYieldPct !== null && h.dividendYieldPct !== undefined) ? (
                              <div className={`${styles.holdingMeta} tabular-nums`}>
                                {h.returnPct !== null && h.returnPct !== undefined && (
                                  <span
                                    className={h.returnPct >= 0 ? styles.positive : styles.negative}
                                  >
                                    {h.returnPct >= 0 ? '+' : ''}
                                    {h.returnPct.toFixed(1)}%
                                  </span>
                                )}
                                {h.returnPct !== null &&
                                  h.returnPct !== undefined &&
                                  h.dividendYieldPct !== null &&
                                  h.dividendYieldPct !== undefined && <span>·</span>}
                                {h.dividendYieldPct !== null && h.dividendYieldPct !== undefined && (
                                  <span>Div {h.dividendYieldPct.toFixed(2)}%</span>
                                )}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <div className={styles.holdingRight}>
                          <span className={`${styles.weightVal} tabular-nums`}>
                            {h.weightPct.toFixed(1)}%
                          </span>
                          <div className={styles.barTrack}>
                            <div
                              className={styles.barFill}
                              style={{ width: `${Math.min(100, Math.max(2, h.weightPct))}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
