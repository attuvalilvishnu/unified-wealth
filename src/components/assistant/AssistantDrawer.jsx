'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Loader2, Send, Trash2, X } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { AiIcon } from './AiIcon';
import styles from './AssistantDrawer.module.css';

const STARTER_PROMPTS = [
  'What is my total portfolio value and top holdings?',
  'How much 2026 RRSP, TFSA & FHSA room do I have left?',
  'Summarize my dividend income and recurring purchases',
  'How much uninvested cash do I have across all accounts?',
  'Analyze my sector exposure and concentration risk',
];

function renderInlineMarkdown(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className={styles.mdCode}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function FormattedMessage({ content }) {
  const lines = String(content || '').split('\n');
  const blocks = [];
  let listItems = [];

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push(
        <ul key={`ul-${blocks.length}`} className={styles.mdList}>
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^[-*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*]\s+/, ''));
    } else {
      flushList();
      if (line.length > 0) {
        blocks.push(
          <p key={`p-${blocks.length}`} className={styles.mdPara}>
            {renderInlineMarkdown(line)}
          </p>
        );
      }
    }
  }
  flushList();

  return <>{blocks}</>;
}

export function AssistantDrawer() {
  const pathname = usePathname();
  const { displayCurrency, showAiButton, userLoading } = usePreferences();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providerLabel, setProviderLabel] = useState('UnifiedWealth AI');

  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();

    let cancelled = false;
    fetch('/api/assistant')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.label) {
          setProviderLabel(data.label);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const sendMessage = async (textOverride = null) => {
    const text = String(textOverride ?? input).trim();
    if (!text || loading) return;

    const nextMessages = [...messages, { role: 'user', content: text }];
    setMessages(nextMessages);
    if (textOverride == null) setInput('');
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages,
          displayCurrency,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Request failed (${res.status})`);
      }
      if (json?.label) {
        setProviderLabel(json.label);
      }
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: json.reply || 'No response received.' },
      ]);
    } catch (err) {
      setError(err?.message || 'Could not reach the AI assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  useEffect(() => {
    const handleOpenEvent = () => setOpen(true);
    window.addEventListener('uw:open-ai-assistant', handleOpenEvent);
    return () => window.removeEventListener('uw:open-ai-assistant', handleOpenEvent);
  }, []);

  if (pathname?.startsWith('/community') && !open) {
    return null;
  }

  return (
    <>
      {/* Also in the top bar, for those who turn this one off in Settings. */}
      {!open && showAiButton && !userLoading && (
        <button
          type="button"
          className={styles.fab}
          onClick={() => setOpen(true)}
          aria-label="Open AI Portfolio Assistant"
          title="Ask AI"
        >
          <AiIcon size={14} />
        </button>
      )}

      {open && (
        <>
          <div
            className={styles.backdrop}
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside
            className={styles.drawer}
            role="dialog"
            aria-label="UnifiedWealth AI Assistant"
          >
            <div className={styles.header}>
              <div className={styles.titleGroup}>
                <div className={styles.titleRow}>
                  <AiIcon size={17} style={{ color: '#2dd4bf' }} />
                  <span>UnifiedWealth AI</span>
                </div>
                <span className={styles.providerBadge}>
                  {providerLabel} · {displayCurrency}
                </span>
              </div>

              <div className={styles.headerActions}>
                {messages.length > 0 && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => {
                      setMessages([]);
                      setError('');
                    }}
                    aria-label="Clear conversation"
                    title="Clear conversation"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Assistant"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className={styles.messages} ref={listRef}>
              {messages.length === 0 ? (
                <div className={styles.emptyState}>
                  <p className={styles.emptyIntro}>
                    Ask anything about your accounts, holdings, CRA contribution room
                    (TFSA, FHSA, RRSP, RESP), dividends, recurring purchases, or general
                    investing.
                  </p>
                  <span className={styles.promptsLabel}>Try asking</span>
                  <div className={styles.promptList}>
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className={styles.promptChip}
                        onClick={() => sendMessage(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`${styles.messageRow} ${
                      msg.role === 'user'
                        ? styles.messageRowUser
                        : styles.messageRowAssistant
                    }`}
                  >
                    <div
                      className={`${styles.bubble} ${
                        msg.role === 'user' ? styles.bubbleUser : styles.bubbleAssistant
                      }`}
                    >
                      {msg.role === 'user' ? (
                        msg.content
                      ) : (
                        <FormattedMessage content={msg.content} />
                      )}
                    </div>
                  </div>
                ))
              )}

              {loading && (
                <div className={`${styles.messageRow} ${styles.messageRowAssistant}`}>
                  <div className={`${styles.bubble} ${styles.bubbleAssistant}`}>
                    <span className={styles.thinking}>
                      <Loader2 size={14} className="animate-spin" />
                      Analyzing your portfolio...
                    </span>
                  </div>
                </div>
              )}

              {error && <div className={styles.errorBox}>{error}</div>}
            </div>

            <form
              className={styles.composer}
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
            >
              <div className={styles.inputRow}>
                <textarea
                  ref={inputRef}
                  rows={1}
                  className={styles.textarea}
                  placeholder="Ask about your portfolio, CRA room, dividends..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={loading}
                />
                <button
                  type="submit"
                  className={styles.sendBtn}
                  disabled={loading || !input.trim()}
                  aria-label="Send message"
                >
                  <Send size={16} />
                </button>
              </div>
              <div className={styles.hint}>
                <span>Enter to send · Shift+Enter for newline</span>
                <span>⌘J / Ctrl+J</span>
              </div>
            </form>
          </aside>
        </>
      )}
    </>
  );
}
