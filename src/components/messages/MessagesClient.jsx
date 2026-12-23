'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, Loader2, Search, Send, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { isMarketToday } from '@/lib/portfolio/dayChange';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { formatCurrency, formatSignedCurrency, maskAmount } from '@/utils/format';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PortfolioRingChart } from '@/components/charts/PortfolioRingChart';
import { SpouseLinkAction } from './SpouseLinkAction';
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

/** Today, Yesterday or the date, shown once above each day's messages. */
function formatMsgDay(iso) {
  const dt = new Date(iso);
  if (!iso || Number.isNaN(dt.getTime())) return '';
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dt.toDateString() === now.toDateString()) return 'Today';
  if (dt.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return dt.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    ...(dt.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

function signedPct(value, decimals = 1) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(decimals)}%`;
}

/** Worded as on the Portfolio page. */
function dayReturnLabel(day, short = false) {
  if (!isMarketToday(day)) return 'Last market day';
  return short ? 'Today' : 'Today’s return';
}

function gainClass(value) {
  if (!Number.isFinite(value)) return '';
  return value >= 0 ? styles.positive : styles.negative;
}

const HOLDINGS_PREVIEW = 6;
const PIE_VIEWS = [
  { key: 'holdings', label: 'Positions', center: 'Symbols' },
  { key: 'sector', label: 'Sectors', center: 'Sectors' },
  { key: 'asset', label: 'Asset mix', center: 'Types' },
];

/** On a phone only one part shows at a time; on wider screens the chat is always in view. */
function isPhone() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 780px)').matches;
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

/** `?chat=` opens that person's chat, as from a message notification. */
export function MessagesClient() {
  const chatWith = useSearchParams()?.get('chat') || '';
  return <Community key={chatWith} chatWith={chatWith} />;
}

function Community({ chatWith }) {
  const { hideBalances } = usePreferences();
  const [users, setUsers] = useState([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [activePeerId, setActivePeerId] = useState(chatWith);
  const [messages, setMessages] = useState([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState(null); // { message } or { peer, upTo } to confirm
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSample, setIsSample] = useState(false);

  const [portfolioByUser, setPortfolioByUser] = useState({});
  const [pieView, setPieView] = useState('holdings'); // 'holdings' | 'sector' | 'asset'
  const [mobilePane, setMobilePane] = useState(chatWith ? 'chat' : 'people'); // 'people' | 'chat' | 'portfolio'
  const [loadFailed, setLoadFailed] = useState(false);
  const [showAllHoldings, setShowAllHoldings] = useState(false);
  const chatRef = useRef(null);
  const activePeerRef = useRef(chatWith);
  const removalsRef = useRef(0);
  const paneRef = useRef(chatWith ? 'chat' : 'people');

  const showPane = useCallback((pane) => {
    paneRef.current = pane;
    setMobilePane(pane);
  }, []);

  const loadThread = useCallback(async () => {
    // Asking for someone's messages marks them as read, so only ask while they are on screen.
    const reading = !(isPhone() && paneRef.current !== 'chat');
    const peerId = reading ? activePeerRef.current : '';
    const removals = removalsRef.current;
    try {
      const qs = peerId ? `?peerId=${encodeURIComponent(peerId)}` : '';
      const res = await fetch(`/api/messages${qs}`);
      if (!res.ok) throw new Error('Could not load messages');
      const data = await res.json();
      // Asked before something was removed, so it would bring it back.
      if (removals !== removalsRef.current) return;
      const people = Array.isArray(data.users) ? data.users : [];
      setIsSample(Boolean(data.isSample));
      setCurrentUserId(data.currentUserId || '');
      setUsers(people);
      window.dispatchEvent(
        new CustomEvent('uw:unread-messages', {
          detail: people.reduce((sum, person) => sum + (person.unreadCount || 0), 0),
        })
      );
      setLoadFailed(false);
      // A reply for someone the user has since moved away from must not replace the open chat.
      if (peerId === activePeerRef.current) {
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      }
      if (!activePeerRef.current && people.length > 0 && !isPhone()) {
        activePeerRef.current = data.activePeerId || people[0].id;
        setActivePeerId(activePeerRef.current);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load the people first, then the open chat, and look for new messages every 12 seconds
  useEffect(() => {
    if (isSample) return undefined;
    const first = window.setTimeout(loadThread, 0);
    const timer = window.setInterval(loadThread, 12000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [activePeerId, mobilePane, isSample, loadThread]);

  // Load selected peer's percentage-only portfolio, and again as the market moves
  const marketRefresh = useMarketRefresh();
  const loadedPortfolio = portfolioByUser[activePeerId];
  const needsPortfolio =
    Boolean(activePeerId) && (!loadedPortfolio || loadedPortfolio.refresh !== marketRefresh);
  useEffect(() => {
    if (!needsPortfolio) return undefined;
    let cancelled = false;
    const save = (data) => {
      if (cancelled) return;
      setPortfolioByUser((prev) => {
        const before = prev[activePeerId];
        // A failed refresh keeps the figures already shown.
        const next = data.error && before?.portfolio ? before : data;
        return { ...prev, [activePeerId]: { ...next, refresh: marketRefresh } };
      });
    };
    fetch(`/api/community/portfolio?userId=${encodeURIComponent(activePeerId)}`)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        save(
          res.ok && json
            ? json
            : {
                shareEnabled: true,
                error: json?.error || `Failed to load allocation (${res.status}).`,
              }
        );
      })
      .catch(() => save({ shareEnabled: true, error: 'Could not load allocation.' }));
    return () => {
      cancelled = true;
    };
  }, [activePeerId, needsPortfolio, marketRefresh]);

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

  const thread = useMemo(
    () => messages.filter((m) => m.senderId === activePeerId || m.recipientId === activePeerId),
    [messages, activePeerId]
  );

  // Scroll the messages only, never the whole page
  useEffect(() => {
    const box = chatRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [thread.length, activePeerId, mobilePane]);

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
    if (peerId !== activePeerId) {
      activePeerRef.current = peerId;
      setActivePeerId(peerId);
      setDraft('');
      setShowAllHoldings(false);
    }
    setUsers((prev) => prev.map((u) => (u.id === peerId ? { ...u, unreadCount: 0 } : u)));
    setErrorMsg('');
    showPane('chat');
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
      if (activePeerRef.current === activePeerId) {
        setMessages((prev) => [...prev, data.message]);
        setDraft('');
      }
      loadThread();
    } catch {
      setErrorMsg('Network error sending message.');
    } finally {
      setSending(false);
    }
  };

  const askToRemove = (what) => {
    setRemoveError('');
    setRemoving(what);
  };

  const closeRemoving = useCallback(() => setRemoving(null), []);

  const handleRemove = async () => {
    const { message, peer, upTo } = removing;
    setRemoveBusy(true);
    setRemoveError('');
    try {
      if (!isSample) {
        const params = new URLSearchParams(message ? { id: message.id } : { peerId: peer.id, upTo });
        const res = await fetch(`/api/messages?${params}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not remove it. Please try again.');
      }
      removalsRef.current += 1;
      setMessages((prev) =>
        prev.filter((m) =>
          message
            ? m.id !== message.id
            : (m.senderId !== peer.id && m.recipientId !== peer.id) ||
              Date.parse(m.createdAt) > Date.parse(upTo)
        )
      );
      setRemoving(null);
      if (!isSample) loadThread();
    } catch (err) {
      setRemoveError(err?.message || 'Could not remove it. Please try again.');
    } finally {
      setRemoveBusy(false);
    }
  };

  const portfolio = peerPortfolio?.portfolio;
  const totals = portfolio?.totals; // only sent when the owner allows it
  const pieViews = PIE_VIEWS.filter(
    ({ key }) =>
      key === 'holdings' ||
      (key === 'sector' ? portfolio?.bySector : portfolio?.byAssetClass)?.length > 0
  );
  const pie = pieViews.find(({ key }) => key === pieView) || PIE_VIEWS[0];
  const holdings = portfolio?.holdings || [];
  const hideOnMobile = (pane) => (mobilePane !== pane ? styles.hideOnMobile : '');

  return (
    <div className={styles.page}>
      <PageHeader
        className={hideOnMobile('people')}
        title="Community"
        subtitle="Message other investors and compare portfolios. Dollar amounts stay hidden unless someone chooses to show their totals in Settings."
      />

      {mobilePane !== 'people' && (
        <div className={styles.phoneBar}>
          <button type="button" className={styles.backBtn} onClick={() => showPane('people')}>
            <ChevronLeft size={18} aria-hidden="true" />
            Community
          </button>
          <div className={styles.segmentGroup} role="group" aria-label="Chat or allocation">
            {[
              ['chat', 'Chat'],
              ['portfolio', 'Allocation'],
            ].map(([pane, label]) => (
              <button
                key={pane}
                type="button"
                aria-pressed={mobilePane === pane}
                className={`${styles.segmentBtn} ${
                  mobilePane === pane ? styles.segmentBtnActive : ''
                }`}
                onClick={() => showPane(pane)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={styles.layout}>
        <section aria-label="Investors" className={`${styles.people} ${hideOnMobile('people')}`}>
          <label className={styles.search}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search investors"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search investors"
            />
          </label>
          <div className={styles.userList}>
            {loading ? (
              <div className={styles.inlineLoader} role="status">
                <Loader2 size={20} className={styles.spinIcon} aria-hidden="true" />
                <span>Loading…</span>
              </div>
            ) : loadFailed && users.length === 0 ? (
              <div className={styles.emptyState}>
                <p>Could not load the community.</p>
                <Button variant="secondary" size="sm" onClick={loadThread}>
                  Try again
                </Button>
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className={styles.emptyState}>
                {search.trim() ? `No one matches “${search.trim()}”.` : 'No other investors yet.'}
              </div>
            ) : (
              filteredUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  aria-current={u.id === activePeerId || undefined}
                  className={`${styles.userItem} ${
                    u.id === activePeerId ? styles.userItemActive : ''
                  }`}
                  onClick={() => handleSelectPeer(u.id)}
                >
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitials(u.displayName)}
                  </span>
                  <span className={styles.userMeta}>
                    <span className={styles.userName}>{u.displayName}</span>
                    <span className={styles.userSub}>
                      {u.lastMessage || u.maskedEmail || 'UnifiedWealth member'}
                    </span>
                  </span>
                  {u.unreadCount > 0 && (
                    <span className={styles.unreadBadge} aria-label={`${u.unreadCount} unread`}>
                      {u.unreadCount}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </section>

        <section aria-label="Direct messages" className={`${styles.chat} ${hideOnMobile('chat')}`}>
          {activePeer && (
            <header className={styles.chatHeader}>
              <span className={styles.avatar} aria-hidden="true">
                {getInitials(activePeer.displayName)}
              </span>
              <div className={styles.userMeta}>
                <h2 className={styles.userName}>{activePeer.displayName}</h2>
                {activePeer.maskedEmail && (
                  <span className={styles.userSub}>{activePeer.maskedEmail}</span>
                )}
              </div>
              <span className={styles.chatHeaderActions}>
                {!isSample && <SpouseLinkAction peer={activePeer} />}
                {thread.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      askToRemove({ peer: activePeer, upTo: thread[thread.length - 1].createdAt })
                    }
                  >
                    Clear chat
                  </Button>
                )}
              </span>
            </header>
          )}

          <div className={styles.chatMessages} ref={chatRef}>
            {!activePeer ? (
              <div className={styles.emptyState}>Choose an investor to start messaging.</div>
            ) : thread.length === 0 ? (
              <div className={styles.emptyState}>
                No messages with {activePeer.displayName} yet. Say hello!
              </div>
            ) : (
              thread.map((m, index) => {
                const mine = m.senderId === currentUserId;
                const day = formatMsgDay(m.createdAt);
                const newDay = index === 0 || day !== formatMsgDay(thread[index - 1].createdAt);
                return (
                  <Fragment key={m.id}>
                    {newDay && day && <span className={styles.day}>{day}</span>}
                    <div className={`${styles.msgRow} ${mine ? styles.msgMine : ''}`}>
                      <div className={styles.msgBubble}>{m.body}</div>
                      <span className={styles.msgTime}>
                        {formatMsgTime(m.createdAt)}
                        {mine && (
                          <button
                            type="button"
                            className={styles.deleteBtn}
                            aria-label={`Delete message: ${m.body.slice(0, 40)}`}
                            onClick={() => askToRemove({ message: m })}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    </div>
                  </Fragment>
                );
              })
            )}
          </div>

          {errorMsg && (
            <p className={styles.error} role="alert">
              {errorMsg}
            </p>
          )}

          <form className={styles.chatForm} onSubmit={handleSend}>
            <input
              type="text"
              className={styles.chatInput}
              placeholder={activePeer ? 'Write a message' : 'Choose an investor first'}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!activePeer || sending}
              maxLength={2000}
              aria-label="Message input"
            />
            <button
              type="submit"
              className={styles.sendBtn}
              aria-label="Send"
              disabled={!activePeer || !draft.trim() || sending}
            >
              <Send size={16} aria-hidden="true" />
            </button>
          </form>
        </section>

        {activePeer && (
          <section
            aria-label="Peer portfolio allocation"
            className={`${styles.portfolio} ${hideOnMobile('portfolio')}`}
          >
            <div>
              <h2 className={styles.sectionTitle}>{activePeer.displayName}’s allocation</h2>
              <p className={styles.note}>
                {totals ? `Percentages, and totals in ${totals.currency}` : 'Percentages only'}
              </p>
            </div>

            {portfolioLoading ? (
              <div className={styles.inlineLoader} role="status">
                <Loader2 size={20} className={styles.spinIcon} aria-hidden="true" />
                <span>Loading allocation…</span>
              </div>
            ) : peerPortfolio?.error ? (
              <div className={styles.emptyState}>
                <p>{peerPortfolio.error}</p>
                <Button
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
                  Try again
                </Button>
              </div>
            ) : !peerPortfolio?.shareEnabled ? (
              <div className={styles.emptyState}>
                {activePeer.displayName} has turned off sharing their allocation.
              </div>
            ) : holdings.length === 0 ? (
              <div className={styles.emptyState}>No positions yet.</div>
            ) : (
              <>
                {Number.isFinite(totals?.portfolioValue) && (
                  <p className={styles.total}>
                    <span>Total portfolio value</span>
                    <strong className="tabular-nums">
                      {maskAmount(formatCurrency(totals.portfolioValue, totals.currency), hideBalances)}
                    </strong>
                  </p>
                )}
                <dl className={styles.stats}>
                  <div>
                    <dt>{dayReturnLabel(portfolio.dayReturnDate)}</dt>
                    <dd className={`tabular-nums ${gainClass(portfolio.dayReturnPct)}`}>
                      {Number.isFinite(portfolio.dayReturnPct)
                        ? signedPct(portfolio.dayReturnPct, 2)
                        : '–'}
                    </dd>
                  </div>
                  <div>
                    <dt>All-time return</dt>
                    <dd className={`tabular-nums ${gainClass(portfolio.allTimeReturnPct)}`}>
                      {Number.isFinite(portfolio.allTimeReturnPct)
                        ? signedPct(portfolio.allTimeReturnPct)
                        : '–'}
                      {Number.isFinite(totals?.allTimeReturn) && (
                        <span className={styles.statAmount}>
                          {maskAmount(
                            formatSignedCurrency(totals.allTimeReturn, totals.currency),
                            hideBalances
                          )}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Dividend yield</dt>
                    <dd className="tabular-nums">
                      {Number.isFinite(portfolio.dividendYieldPct)
                        ? `${portfolio.dividendYieldPct.toFixed(2)}%`
                        : '–'}
                    </dd>
                  </div>
                </dl>
                {Number.isFinite(portfolio.allTimeReturnPct) && (
                  <p className={styles.note}>
                    All-time return also counts dividends and shares already sold, so it differs
                    from the positions below.
                    {portfolio.allTimeReturnMayMissDeposits &&
                      ' Older deposits may be missing from it.'}
                  </p>
                )}

                {pieViews.length > 1 && (
                  <div className={styles.segmentGroup} role="group" aria-label="Chart breakdown">
                    {pieViews.map(({ key, label }) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={pie.key === key}
                        className={`${styles.segmentBtn} ${
                          pie.key === key ? styles.segmentBtnActive : ''
                        }`}
                        onClick={() => setPieView(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <PortfolioRingChart
                  items={pieChartData}
                  centerTitle={`${pieChartData.length}`}
                  centerSubtitle={pie.center}
                  showInstrumentLogos={pie.key === 'holdings'}
                  showFloatingPills={false}
                  ariaLabel={`${activePeer.displayName} ${pie.label} allocation ring chart`}
                />

                <div className={styles.holdings}>
                  <h3 className={styles.sectionTitle}>Positions ({portfolio.totalSymbols})</h3>
                  <ul className={styles.list}>
                    {(showAllHoldings ? holdings : holdings.slice(0, HOLDINGS_PREVIEW)).map((h) => (
                      <li key={h.ticker} className={styles.holdingRow}>
                        <InstrumentLogo
                          symbol={h.ticker}
                          assetType={h.assetType}
                          securityName={h.securityName}
                          size={34}
                        />
                        <span className={styles.userMeta}>
                          <span className={styles.userName}>{h.ticker}</span>
                          <span className={styles.userSub}>{h.securityName}</span>
                        </span>
                        <span className={`${styles.holdingRight} tabular-nums`}>
                          <span className={styles.weight}>{h.weightPct.toFixed(1)}%</span>
                          {Number.isFinite(h.dayReturnPct) && (
                            <span>
                              {dayReturnLabel(portfolio.dayReturnDate, true)}{' '}
                              <span className={gainClass(h.dayReturnPct)}>
                                {signedPct(h.dayReturnPct, 2)}
                              </span>
                            </span>
                          )}
                          {Number.isFinite(h.returnPct) && (
                            <span>
                              All time{' '}
                              <span className={gainClass(h.returnPct)}>{signedPct(h.returnPct)}</span>
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {holdings.length > HOLDINGS_PREVIEW && (
                    <button
                      type="button"
                      className={styles.showAll}
                      aria-expanded={showAllHoldings}
                      onClick={() => setShowAllHoldings((open) => !open)}
                    >
                      {showAllHoldings ? 'Show less' : `Show all (${holdings.length})`}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        )}
      </div>

      <Modal
        open={Boolean(removing)}
        onClose={closeRemoving}
        title={removing?.message ? 'Delete this message?' : 'Clear this chat?'}
      >
        <div className={styles.confirm}>
          {removing?.message ? (
            <>
              <p className={styles.quote}>{removing.message.body}</p>
              <p>It will be removed for both of you. This can’t be undone.</p>
            </>
          ) : (
            <p>
              The messages will be removed for you only. {removing?.peer?.displayName} will still
              see them. This can’t be undone.
            </p>
          )}
          {removeError && (
            <p className={styles.confirmError} role="alert">
              {removeError}
            </p>
          )}
          <div className={styles.confirmActions}>
            <Button onClick={closeRemoving}>Cancel</Button>
            <Button variant="danger" disabled={removeBusy} onClick={handleRemove}>
              {removing?.message ? 'Delete' : 'Clear'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
