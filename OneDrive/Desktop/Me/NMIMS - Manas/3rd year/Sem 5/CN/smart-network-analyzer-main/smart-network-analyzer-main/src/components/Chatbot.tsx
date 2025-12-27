import React, { useState, useEffect } from 'react';

interface ChatMessage {
  sender: 'user' | 'bot';
  text: string;
  // optional marker for optimistic UI
  pending?: boolean;
  // track whether the message is expanded in the UI
  expanded?: boolean;
  // optional id pointing to full server-side response
  full_id?: string;
}

interface ChatbotProps {
  metrics: any; // live metrics object from NetworkDashboard
  onClose: () => void;
}

const Chatbot: React.FC<ChatbotProps> = ({ metrics, onClose }) => {
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetchingFullAuto, setFetchingFullAuto] = useState(false);
  const [fetchingFullIds, setFetchingFullIds] = useState<string[]>([]);
  const STORAGE_KEY = 'sna_chat_history_v1';
  // API base: prefer Vite env var VITE_API_BASE (e.g. http://localhost:8000) else default to hostname:8000
  const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
  const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;

  // Sanitize AI text: remove debug/metadata blobs, long numeric arrays, and keep only first sentence
  const sanitizeText = (raw: string | undefined) => {
    if (!raw) return '';
    let t = String(raw);
    // remove common metadata keys and their values
    t = t.replace(/\b(created_at|total_duration|load_duration|prompt_eval_count|prompt_eval_duration|eval_count|eval_duration|context|model|response|done_reason|updatedAt)\b\s*[:=]\s*[^\n,}]*/gi, '');
    // remove JSON-like arrays of numbers
    t = t.replace(/\[[\d,\s]+\]/g, '');
    // remove stray large JSON objects
    t = t.replace(/\{[^\}]{100,}\}/g, '');
    // collapse whitespace
    t = t.replace(/\s+/g, ' ').trim();
    // split into sentences and take first short sentence (concise conversational reply)
    const sentences = t.match(/[^.!?]+[.!?]*/g) || [t];
    const keep = sentences.slice(0, 1).join(' ').trim();
    return keep || t.slice(0, 300).trim();
  };

  // Attempt to repair tokenized outputs like 'J itter' or 'J i t t e r' into 'Jitter'
  const detokenize = (s: string) => {
    if (!s) return s;
    let out = s;
    // collapse multi-space first
    out = out.replace(/\s+/g, ' ');
    // join single-letter sequences: 'J i t t e r' -> 'Jitter'
    out = out.replace(/((?:[A-Za-z]\s+){2,}[A-Za-z])/g, (m) => m.replace(/\s+/g, ''));
    // fix patterns like 'J itter' or 'G iven' -> 'Jitter', 'Given'
    out = out.replace(/\b([A-Za-z])\s+([a-z]{2,})/g, '$1$2');
    return out;
  };

  const normalizeForDisplay = (raw: string | undefined) => {
    if (!raw) return '';
    let t = String(raw);
    // normalize CRLF, collapse multiple spaces but keep single newlines
    t = t.replace(/\r\n/g, '\n');
    t = t.replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/\n\s+/g, '\n');
    t = t.replace(/\s+\n/g, '\n');
    // collapse any remaining multiple whitespace into single space, then restore single newlines
    t = t.split('\n').map(s => s.trim().replace(/\s+/g, ' ')).join('\n');
    // remove space before punctuation
    t = t.replace(/\s+([,\.\!\?:;\)\]\%\>\}])/g, '$1');
    t = t.replace(/([\(\[\{])\s+/g, '$1');
    // apply detokenization heuristics
    t = detokenize(t);
    return t.trim();
  };

  const prettifyText = (raw: string | undefined) => {
    if (!raw) return '';
    let t = String(raw);
    // Unescape common unicode escape for apostrophe
    t = t.replace(/\\u0027/g, "'");
    // Replace smart quotes and dashes with ASCII equivalents
    t = t.replace(/\u2019/g, "'").replace(/\u2018/g, "'");
    t = t.replace(/\u201c/g, '"').replace(/\u201d/g, '"');
    // Replace common mojibake sequences often seen when encoding mismatches
    t = t.split('â€™').join("'");
    t = t.split('â€œ').join('"');
    t = t.split('â€”').join('-');
    // Collapse repeated spaces/newlines and trim
    t = t.replace(/\r\n/g, '\n');
    t = t.split('\n').map(s => s.trim()).join('\n');
    t = t.replace(/\s+/g, ' ');
    // remove space before punctuation
    t = t.replace(/\s+([,\.\!\?:;\)\]\%\>\}])/g, '$1');
    t = t.replace(/([\(\[\{])\s+/g, '$1');
    // apply detokenization heuristics
    t = detokenize(t);
    return t.trim();
  };

  // Load persisted chat on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        setChat(parsed.slice(-200)); // keep last 200 messages max
      }
    } catch (e) {
      // ignore parse errors
    }
  }, []);

  // Persist chat on changes
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(chat.slice(-200)));
    } catch (e) {
      // ignore quota errors
    }
  }, [chat]);

  const handleSend = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.stopPropagation();
      if ((e as any).preventDefault) (e as any).preventDefault();
    }
    if (!input.trim()) return;
    const question = input.trim();

    const simpleGreetings = ['hello', 'hi', 'hey', 'greetings'];
    if (simpleGreetings.includes(question.toLowerCase())) {
      setChat(prev => [...prev, { sender: 'user' as const, text: question }, { sender: 'bot' as const, text: 'Hello! How can I help you today?' }].slice(-500));
      setInput('');
      return;
    }

    // Optimistic UI
    setChat(prev => [...prev, { sender: 'user' as const, text: question, pending: true }].slice(-500));
    setInput('');
    setLoading(true);

    try {
      // helper: fetch the persisted full reply with retries (exponential backoff)
      const fetchFullWithRetries = async (id: string, attempts = 5) => {
        let delay = 300;
        for (let i = 0; i < attempts; i++) {
          try {
            const resp = await fetch(`${API_BASE}/chat/full/${id}`);
            if (resp.ok) {
              const jf = await resp.json();
              if (jf && jf.text) return jf.text;
            }
          } catch (err) {
            // ignore and retry
          }
          // wait before next attempt
          await new Promise(res => setTimeout(res, delay));
          delay = Math.min(2000, delay * 2);
        }
        return null;
      };

  const streamUrl = `${API_BASE}/chat/stream`;
      const controller = new AbortController();
      const signal = controller.signal;

      setChat(prev => {
        const copy = [...prev];
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].sender === 'user' && copy[i].pending) {
            copy[i] = { sender: 'user' as const, text: copy[i].text };
            break;
          }
        }
        copy.push({ sender: 'bot' as const, text: '' });
        return copy.slice(-500);
      });

      // Try streaming endpoint
      try {
        const res = await fetch(streamUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question, context: JSON.stringify(metrics), num_predict: 3000, timeout: 300 }),
          signal
        });

        if (!res.ok || !res.body) throw new Error('Stream unavailable');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let finished = false;
        let buffer = '';
        let fullBuilder = '';
        let lastFullId: string | null = null;

        while (!finished) {
          const { value, done } = await reader.read();
          if (done) { finished = true; break; }
          buffer += decoder.decode(value, { stream: true });
          let parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const part of parts) {
            const line = part.trim();
            if (!line) continue;
            const lines = line.split('\n');
            for (const l of lines) {
              if (!l.toLowerCase().startsWith('data:')) continue;
              const chunk = l.replace(/^data:\s*/i, '');
              if (chunk.startsWith('__FULL_ID__:')) {
                lastFullId = chunk.split(':', 2)[1].trim();
                setChat(prev => {
                  const copy = [...prev];
                  for (let i = copy.length - 1; i >= 0; i--) {
                    if (copy[i].sender === 'bot') { copy[i] = { ...copy[i], full_id: lastFullId }; break; }
                  }
                  return copy.slice(-500);
                });
                continue;
              }
              fullBuilder += (chunk + ' ');
              const short = sanitizeText(fullBuilder);
              const cleanedShort = detokenize(prettifyText(normalizeForDisplay(short)));
              setChat(prev => {
                const copy = [...prev];
                for (let i = copy.length - 1; i >= 0; i--) {
                  if (copy[i].sender === 'bot') { copy[i] = { sender: 'bot' as const, text: cleanedShort }; if (lastFullId) copy[i].full_id = lastFullId; break; }
                }
                return copy.slice(-500);
              });
            }
          }
        }

        if (buffer.trim()) {
          const leftover = buffer.replace(/(^data:\s*)/g, '');
          const cleaned = prettifyText(normalizeForDisplay(sanitizeText(leftover)));
          setChat(prev => {
            const copy = [...prev];
            for (let i = copy.length - 1; i >= 0; i--) {
              if (copy[i].sender === 'bot') {
                const prevText = copy[i].text || '';
                const needsSep = prevText && !/\s$/.test(prevText) && cleaned && !/^\s/.test(cleaned);
                copy[i] = { sender: 'bot' as const, text: prevText + (needsSep ? ' ' : '') + cleaned };
                break;
              }
            }
            return copy.slice(-500);
          });
        }

        if (lastFullId) {
          setFetchingFullAuto(true);
          try {
            // try with retries in case the server emits the id a bit later or the persisted file isn't immediately readable
            const fullTextRaw = await fetchFullWithRetries(lastFullId);
            if (fullTextRaw) {
              const fullText = normalizeForDisplay(prettifyText(fullTextRaw));
              setChat(prev => {
                const copy = [...prev];
                for (let i = copy.length - 1; i >= 0; i--) {
                  if (copy[i].sender === 'bot') { copy[i] = { ...copy[i], text: fullText, full_id: lastFullId }; break; }
                }
                return copy.slice(-500);
              });
            } else {
              // fallback to non-streaming full request if retries failed
              const apiUrl = `${API_BASE}/chat`;
              const r2 = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ question, context: JSON.stringify(metrics), num_predict: 3000, timeout: 300 })
              });
              if (r2.ok) {
                const d2 = await r2.json();
                const cleanedAnswer = normalizeForDisplay(prettifyText(sanitizeText(d2.answer || d2.response || d2.text || fullBuilder)));
                const fullId2 = d2.full_id;
                setChat(prev => {
                  const copy = [...prev];
                  for (let i = copy.length - 1; i >= 0; i--) {
                    if (copy[i].sender === 'bot') { copy[i] = { sender: 'bot' as const, text: cleanedAnswer, full_id: fullId2 }; break; }
                  }
                  return copy.slice(-500);
                });
              }
            }
          } catch (e) {
            // ignore
          } finally { setFetchingFullAuto(false); }
        } else if (fullBuilder.trim()) {
          setFetchingFullAuto(true);
          try {
            const apiUrl = `${API_BASE}/chat`;
            const r2 = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ question, context: JSON.stringify(metrics), num_predict: 3000, timeout: 300 })
            });
            if (r2.ok) {
              const d2 = await r2.json();
              const cleanedAnswer = normalizeForDisplay(prettifyText(sanitizeText(d2.answer || d2.response || d2.text || fullBuilder)));
              const fullId2 = d2.full_id;
              setChat(prev => {
                const copy = [...prev];
                for (let i = copy.length - 1; i >= 0; i--) {
                  if (copy[i].sender === 'bot') { copy[i] = { sender: 'bot' as const, text: cleanedAnswer, full_id: fullId2 }; break; }
                }
                return copy.slice(-500);
              });
            }
          } catch (e) {
            // ignore
          } finally { setFetchingFullAuto(false); }
        }
      } catch (streamErr) {
        // fallback to non-streaming
  const apiUrl = `${API_BASE}/chat`;
        const r = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question, context: JSON.stringify(metrics), num_predict: 3000, timeout: 300 })
        });
        const data = await r.json();
        const cleanedAnswer = prettifyText(normalizeForDisplay(sanitizeText(data.answer || data.response || '')));
        const fullId = data.full_id;
        setChat(prev => {
          const copy = [...prev];
          for (let i = copy.length - 1; i >= 0; i--) {
            if (copy[i].sender === 'bot') { copy[i] = { sender: 'bot' as const, text: cleanedAnswer, full_id: fullId }; break; }
          }
          return copy.slice(-500);
        });
      }
    } catch (e) {
      setChat(prev => {
        const copy = [...prev];
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].sender === 'user' && copy[i].pending) { copy[i] = { sender: 'user' as const, text: copy[i].text }; break; }
        }
        copy.push({ sender: 'bot' as const, text: 'AI backend error.' });
        return copy.slice(-500);
      });
    } finally {
      setLoading(false);
    }
  };

  // Fetch full reply by id and append it below the message at index
  const handleShowFull = async (index: number, fullId?: string) => {
    if (!fullId) return;
    if (fetchingFullIds.includes(fullId)) return;
    setFetchingFullIds(prev => [...prev, fullId]);
    try {
  const res = await fetch(`${API_BASE}/chat/full/${fullId}`);
      const j = await res.json();
      if (j && j.text) {
        const fullText = normalizeForDisplay(j.text);
        setChat(prev => {
          const copy = [...prev];
          const idx = Math.min(Math.max(0, index), copy.length - 1);
          if (copy[idx + 1] && copy[idx + 1].sender === 'bot' && copy[idx + 1].text === fullText) return copy;
          copy.splice(idx + 1, 0, { sender: 'bot' as const, text: fullText, expanded: true });
          return copy.slice(-500);
        });
      }
    } catch (e) {
      // ignore
    } finally {
      setFetchingFullIds(prev => prev.filter(id => id !== fullId));
    }
  };

  // Force-fetch a full reply for a bot message. If fullId exists, reuse handleShowFull.
  // Otherwise, re-request a complete reply from the backend using the preceding user message as the question.
  const handleFetchFullRegardless = async (index: number, fullId?: string) => {
    if (fullId) {
      await handleShowFull(index, fullId);
      return;
    }
    const key = `force-${index}`;
    if (fetchingFullIds.includes(key)) return;
    setFetchingFullIds(prev => [...prev, key]);
    try {
      // find previous user message to use as question
      let question = '';
      for (let i = index; i >= 0; i--) {
        const m = chat[i];
        if (!m) continue;
        if (m.sender === 'user') { question = m.text; break; }
      }
  const apiUrl = `${API_BASE}/chat`;
      const r = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, context: JSON.stringify(metrics), num_predict: 3000, timeout: 300 })
      });
      if (r.ok) {
        const d = await r.json();
        const fullText = normalizeForDisplay(prettifyText(d.text || d.answer || d.response || ''));
        const newFullId = d.full_id;
        setChat(prev => {
          const copy = [...prev];
          const idx = Math.min(Math.max(0, index), copy.length - 1);
          // avoid duplicate insert
          if (copy[idx + 1] && copy[idx + 1].sender === 'bot' && copy[idx + 1].text === fullText) return copy;
          copy.splice(idx + 1, 0, { sender: 'bot' as const, text: fullText, expanded: true, full_id: newFullId });
          return copy.slice(-500);
        });
      }
    } catch (e) {
      // ignore
    } finally {
      setFetchingFullIds(prev => prev.filter(id => id !== key));
    }
  };

  return (
    <div className="flex flex-col h-96">
      <div className="flex-1 overflow-y-auto p-2 bg-muted rounded-t" style={{ overflowX: 'hidden' }}>
        {chat.length === 0 && <div className="text-muted-foreground">Ask me anything about your network!</div>}
        {chat.map((msg, idx) => (
          <div key={idx} className={`mb-4 ${msg.sender === 'user' ? 'text-right' : 'text-left'}`}>
            <div className={`inline-block p-4 rounded-lg max-w-[85%] whitespace-pre-wrap break-words leading-relaxed shadow-sm
              ${msg.sender === 'user' ? 'bg-primary text-white' : 'bg-background border'}`}
            >
              <div className="font-medium mb-1">{msg.sender === 'user' ? 'You' : 'AI'}</div>
              <div className="space-y-2">
                {(() => {
                  const maxPreview = 300;
                  const isLong = msg.text && msg.text.length > maxPreview;
                  const preview = isLong ? msg.text.slice(0, maxPreview).trim() + '...' : msg.text;
                  const displayFull = normalizeForDisplay(prettifyText(msg.text));
                  const displayPreview = normalizeForDisplay(prettifyText(preview));
                  return (
                    <>
                      <div className="m-0">{(msg.expanded || !isLong) ? displayFull.split('\n').map((l, i) => <p key={i} className="m-0">{l}</p>) : displayPreview.split('\n').map((l, i) => <p key={i} className="m-0">{l}</p>)}</div>
                      {msg.full_id && (
                        <button
                          className="text-sm text-primary mt-2 underline"
                          onClick={() => handleShowFull(idx, msg.full_id)}
                          disabled={fetchingFullIds.includes(msg.full_id)}
                        >
                          {fetchingFullIds.includes(msg.full_id) ? 'Loading…' : 'Show full answer'}
                        </button>
                      )}
                      {/* Always offer a manual fetch so users can recover when streaming stalls */}
                      <button
                        className="text-sm text-primary mt-2 underline ml-2"
                        onClick={() => handleFetchFullRegardless(idx, msg.full_id)}
                        disabled={fetchingFullIds.includes(msg.full_id || `force-${idx}`)}
                      >
                        {fetchingFullIds.includes(msg.full_id || `force-${idx}`) ? 'Loading…' : 'Fetch full answer'}
                      </button>
                      {isLong && (
                        <button
                          className="text-sm text-primary mt-2 underline"
                          onClick={async () => {
                            if (msg.full_id) { await handleShowFull(idx, msg.full_id); return; }
                            const remaining = msg.text.slice(maxPreview).trim();
                            if (!remaining) {
                              setChat(prev => { const copy = [...prev]; if (copy[idx]) copy[idx] = { ...copy[idx], expanded: !copy[idx].expanded }; return copy; });
                              return;
                            }
                            const toAppend = normalizeForDisplay(prettifyText(remaining));
                            setChat(prev => { const copy = [...prev]; copy.splice(idx + 1, 0, { sender: 'bot' as const, text: toAppend, expanded: true }); return copy.slice(-500); });
                          }}
                        >
                          {(msg.expanded) ? 'Show less' : 'Show more'}
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        ))}
        {fetchingFullAuto ? <div className="text-muted-foreground">Loading full answer…</div> : (loading && <div className="text-muted-foreground">AI is typing...</div>)}
      </div>
      <div className="flex gap-2 p-2 border-t bg-background">
        <input
          className="flex-1 border rounded px-2 py-1 bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { handleSend(e); }
            e.stopPropagation();
          }}
          placeholder="Type your question..."
          disabled={loading}
        />
        <button type="button" className="bg-primary text-white px-4 py-1 rounded" onClick={(e) => handleSend(e)} disabled={loading}>Send</button>
        <button className="ml-2 text-xl" onClick={onClose} title="Close">&times;</button>
        <button
          type="button"
          className="ml-2 px-2 py-1 border rounded text-sm bg-red-50 text-red-600"
          onClick={() => { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} setChat([]); }}
          title="Start a new chat"
        >
          New Chat
        </button>
      </div>
    </div>
  );
};

export default Chatbot;
