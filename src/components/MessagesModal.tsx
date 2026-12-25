import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Loader2,
  MessageCircle,
  Search,
  Send,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  ConversationThreadDTO,
  DirectMessageDTO,
  PublicUserSummaryDTO,
  UserProfile,
} from '../types/media.ts';

export type WsDmEvent =
  | { type: 'dm:message'; message: DirectMessageDTO; seq: number }
  | { type: 'dm:read'; byUserId: string; seq: number };

interface MessagesModalProps {
  open: boolean;
  currentUser: UserProfile | null;
  initialPartner: PublicUserSummaryDTO | null;
  latestWsEvent: WsDmEvent | null;
  onUnreadChange: (count: number) => void;
  onClose: () => void;
  onOpenAuth: () => void;
  onViewCreator?: (user: PublicUserSummaryDTO) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CV';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

function Avatar({
  src,
  name,
  sizeClass = 'w-10 h-10 text-xs',
}: {
  src: string | null;
  name: string;
  sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover bg-[#18181C] border border-white/12 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full bg-gradient-to-br from-[#27272A] to-[#141418] border border-white/12 flex items-center justify-center font-display font-bold text-[#F4F4F5] shrink-0`}
    >
      {getInitials(name)}
    </div>
  );
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function MessagesModal({
  open,
  currentUser,
  initialPartner,
  latestWsEvent,
  onUnreadChange,
  onClose,
  onOpenAuth,
  onViewCreator,
}: MessagesModalProps) {
  const [threads, setThreads] = useState<ConversationThreadDTO[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [activePartner, setActivePartner] = useState<PublicUserSummaryDTO | null>(null);
  const [messages, setMessages] = useState<DirectMessageDTO[]>([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [peopleQuery, setPeopleQuery] = useState('');
  const [peopleResults, setPeopleResults] = useState<PublicUserSummaryDTO[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activePartnerRef = useRef<PublicUserSummaryDTO | null>(null);
  activePartnerRef.current = activePartner;

  const loadThreads = useCallback(async () => {
    if (!currentUser) return;
    setLoadingThreads(true);
    try {
      const res = await authFetch('/api/messages/threads');
      if (!res.ok) throw new Error('Unable to load your conversations.');
      const data = (await res.json()) as {
        threads: ConversationThreadDTO[];
        unreadTotal: number;
      };
      setThreads(data.threads ?? []);
      onUnreadChange(data.unreadTotal ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations.');
    } finally {
      setLoadingThreads(false);
    }
  }, [currentUser, onUnreadChange]);

  const openConversation = useCallback(
    async (partner: PublicUserSummaryDTO) => {
      if (!currentUser) return;
      setActivePartner(partner);
      setLoadingChat(true);
      setError(null);
      try {
        const res = await authFetch(`/api/messages/${encodeURIComponent(partner.id)}`);
        if (!res.ok) {
          throw new Error('Could not load conversation.');
        }
        const data = (await res.json()) as {
          partner: PublicUserSummaryDTO;
          messages: DirectMessageDTO[];
        };
        setActivePartner(data.partner);
        setMessages(data.messages ?? []);
        setThreads((prev) => {
          const updated = prev.map((t) =>
            t.partner.id === partner.id ? { ...t, unreadCount: 0 } : t,
          );
          const total = updated.reduce((acc, t) => acc + t.unreadCount, 0);
          onUnreadChange(total);
          return updated;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to open chat.');
      } finally {
        setLoadingChat(false);
      }
    },
    [currentUser, onUnreadChange],
  );

  // Initialize modal on open
  useEffect(() => {
    if (!open) return;
    setError(null);
    if (!currentUser) return;
    void loadThreads();
    if (initialPartner && initialPartner.id !== currentUser.id) {
      void openConversation(initialPartner);
    } else {
      setActivePartner(null);
      setMessages([]);
    }
  }, [open, currentUser, initialPartner, loadThreads, openConversation]);

  // Search people to start a new DM
  useEffect(() => {
    if (!open || !currentUser) return;
    const q = peopleQuery.trim();
    if (!q) {
      setPeopleResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingPeople(true);
      try {
        const res = await authFetch(`/api/search?q=${encodeURIComponent(q)}&type=all`);
        if (!res.ok) return;
        const data = (await res.json()) as { users: PublicUserSummaryDTO[] };
        if (!cancelled) {
          setPeopleResults((data.users ?? []).filter((u) => !u.isSelf && u.id !== currentUser.id));
        }
      } finally {
        if (!cancelled) setSearchingPeople(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, currentUser, peopleQuery]);

  // Handle incoming real-time WebSocket events while modal is open
  useEffect(() => {
    if (!open || !currentUser || !latestWsEvent) return;

    if (latestWsEvent.type === 'dm:message') {
      const msg = latestWsEvent.message;
      const partnerId = msg.senderId === currentUser.id ? msg.recipientId : msg.senderId;
      const currentActive = activePartnerRef.current;

      if (currentActive && currentActive.id === partnerId) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderId === partnerId && msg.recipientId === currentUser.id) {
          void authFetch(`/api/messages/${encodeURIComponent(partnerId)}/read`, {
            method: 'POST',
          });
        }
      }
      // Refresh thread summary cleanly so unread & partner details stay exact
      void loadThreads();
    } else if (latestWsEvent.type === 'dm:read') {
      const readerId = latestWsEvent.byUserId;
      setMessages((prev) =>
        prev.map((m) =>
          m.senderId === currentUser.id && m.recipientId === readerId && !m.readAt
            ? { ...m, readAt: new Date().toISOString() }
            : m,
        ),
      );
    }
  }, [latestWsEvent, open, currentUser, loadThreads]);

  // Auto-scroll chat to bottom when messages change
  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activePartner?.id]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePartner || !currentUser) return;
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError(null);
    try {
      const res = await authFetch(`/api/messages/${encodeURIComponent(activePartner.id)}`, {
        method: 'POST',
        body: JSON.stringify({ body: trimmed }),
      });
      const data = (await res.json()) as { message?: DirectMessageDTO; error?: string };
      if (!res.ok || !data.message) {
        throw new Error(data.error || 'Could not send message.');
      }
      const created = data.message;
      setDraft('');
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      void loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setSending(false);
    }
  };

  const lastOwnSentMessageId = useMemo(() => {
    if (!currentUser) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]!.senderId === currentUser.id) {
        return messages[i]!.id;
      }
    }
    return null;
  }, [messages, currentUser]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Private messages"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-full sm:h-[min(84vh,680px)] sm:max-w-4xl bg-[#0E0E12] sm:rounded-2xl border-0 sm:border border-white/10 overflow-hidden flex flex-col shadow-2xl">
        {/* Top bar */}
        <header className="h-14 px-4 sm:px-5 border-b border-white/8 flex items-center justify-between gap-3 shrink-0 bg-[#111116]">
          <div className="flex items-center gap-2.5 min-w-0">
            {activePartner && (
              <button
                type="button"
                onClick={() => setActivePartner(null)}
                aria-label="Back to conversations"
                className="md:hidden min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <MessageCircle className="w-4 h-4 text-[#E11D48] shrink-0" />
            <h2 className="font-display text-base font-bold text-white truncate">
              {activePartner ? activePartner.displayName : 'Private Messages'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close messages"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {!currentUser ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <MessageCircle className="w-10 h-10 text-[#52525B] mb-3" />
            <h3 className="font-display text-lg font-bold text-white">
              Sign in to send private messages
            </h3>
            <p className="text-sm text-[#A1A1AA] mt-1.5 max-w-sm">
              Connect with creators, follow their vaults, and chat privately in real time.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAuth();
              }}
              className="mt-5 px-6 py-2.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-sm font-semibold cursor-pointer"
            >
              Sign In
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex">
            {/* Left pane: Conversation List + New Message User Search */}
            <aside
              className={`w-full md:w-80 shrink-0 border-r border-white/8 flex flex-col bg-[#0C0C10] ${
                activePartner ? 'hidden md:flex' : 'flex'
              }`}
            >
              <div className="p-3 border-b border-white/8">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={peopleQuery}
                    onChange={(e) => setPeopleQuery(e.target.value)}
                    placeholder="Find a creator to message..."
                    className="w-full pl-9 pr-8 py-2 rounded-lg bg-[#16161C] border border-white/8 text-xs text-white placeholder-[#71717A] focus:outline-none focus:border-[#E11D48]"
                  />
                  {peopleQuery && (
                    <button
                      type="button"
                      onClick={() => setPeopleQuery('')}
                      aria-label="Clear people search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/6">
                {peopleQuery.trim() ? (
                  <div className="p-2 space-y-1">
                    <p className="px-2 py-1 text-[11px] font-medium text-[#71717A] uppercase tracking-wider">
                      Start Chat
                    </p>
                    {searchingPeople ? (
                      <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#A1A1AA]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Searching...
                      </div>
                    ) : peopleResults.length === 0 ? (
                      <p className="px-2 py-4 text-xs text-[#71717A] text-center">
                        No users found for "{peopleQuery.trim()}".
                      </p>
                    ) : (
                      peopleResults.map((person) => (
                        <button
                          key={person.id}
                          type="button"
                          onClick={() => {
                            setPeopleQuery('');
                            void openConversation(person);
                          }}
                          className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-white/[0.04] text-left transition-colors min-h-[56px] cursor-pointer"
                        >
                          <Avatar src={person.avatarUrl} name={person.displayName} />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-white truncate">
                              {person.displayName}
                            </p>
                            <p className="text-xs font-mono text-[#71717A] truncate">
                              {person.handle}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                ) : loadingThreads && threads.length === 0 ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#A1A1AA]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading inbox...
                  </div>
                ) : threads.length === 0 ? (
                  <div className="p-6 text-center">
                    <MessageCircle className="w-7 h-7 text-[#52525B] mx-auto mb-2" />
                    <p className="text-sm font-medium text-white">No conversations yet</p>
                    <p className="text-xs text-[#71717A] mt-1">
                      Search for any creator above or tap Message on their profile.
                    </p>
                  </div>
                ) : (
                  threads.map((thread) => {
                    const isSelected = activePartner?.id === thread.partner.id;
                    const isOwnLast = thread.lastMessage.senderId === currentUser.id;
                    return (
                      <button
                        key={thread.partner.id}
                        type="button"
                        onClick={() => void openConversation(thread.partner)}
                        className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors min-h-[68px] cursor-pointer ${
                          isSelected ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <Avatar src={thread.partner.avatarUrl} name={thread.partner.displayName} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p
                              className={`text-sm truncate ${
                                thread.unreadCount > 0
                                  ? 'font-bold text-white'
                                  : 'font-medium text-[#F4F4F5]'
                              }`}
                            >
                              {thread.partner.displayName}
                            </p>
                            <span className="text-[11px] text-[#71717A] shrink-0 tabular-nums">
                              {formatMessageTime(thread.lastMessage.createdAt)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                thread.unreadCount > 0 ? 'text-white font-medium' : 'text-[#A1A1AA]'
                              }`}
                            >
                              {isOwnLast ? 'You: ' : ''}
                              {thread.lastMessage.body}
                            </p>
                            {thread.unreadCount > 0 && (
                              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#E11D48] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                                {thread.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Right pane: Active Chat */}
            <section
              className={`flex-1 min-w-0 flex flex-col bg-[#0E0E12] ${
                activePartner ? 'flex' : 'hidden md:flex'
              }`}
            >
              {!activePartner ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <MessageCircle className="w-10 h-10 text-[#52525B] mb-3" />
                  <h3 className="font-display text-lg font-bold text-white">Your Inbox</h3>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 max-w-sm">
                    Select a conversation or search for a creator on the left to start chatting privately.
                  </p>
                </div>
              ) : (
                <>
                  {/* Partner Header inside chat pane */}
                  <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-3 bg-[#101015]">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        src={activePartner.avatarUrl}
                        name={activePartner.displayName}
                        sizeClass="w-9 h-9 text-xs"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {activePartner.displayName}
                        </p>
                        <p className="text-xs font-mono text-[#71717A] truncate">
                          {activePartner.handle}
                          {activePartner.followerCount > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>{activePartner.followerCount} followers</span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    {onViewCreator && (
                      <button
                        type="button"
                        onClick={() => onViewCreator(activePartner)}
                        className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        View Profile
                      </button>
                    )}
                  </div>

                  {/* Message history */}
                  <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                    {error && (
                      <div className="p-2.5 rounded-lg bg-[#E11D48]/12 border border-[#E11D48]/30 text-xs text-[#FDA4AF]">
                        {error}
                      </div>
                    )}

                    {loadingChat ? (
                      <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#A1A1AA]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading messages...
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="py-14 text-center">
                        <p className="text-sm font-medium text-white">
                          Start a conversation with {activePartner.displayName}
                        </p>
                        <p className="text-xs text-[#71717A] mt-1">
                          Private messages are delivered instantly.
                        </p>
                      </div>
                    ) : (
                      messages.map((msg) => {
                        const isMine = msg.senderId === currentUser.id;
                        const isLastMine = msg.id === lastOwnSentMessageId;
                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                          >
                            <div
                              className={`max-w-[80%] sm:max-w-[70%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                                isMine
                                  ? 'bg-[#E11D48] text-white rounded-br-sm'
                                  : 'bg-[#18181F] text-[#F4F4F5] border border-white/8 rounded-bl-sm'
                              }`}
                            >
                              {msg.body}
                            </div>
                            <div className="mt-1 flex items-center gap-1 text-[10px] text-[#71717A] tabular-nums px-1">
                              <span>{formatMessageTime(msg.createdAt)}</span>
                              {isMine && isLastMine && (
                                <span className="inline-flex items-center gap-0.5 text-[#A1A1AA]">
                                  {msg.readAt ? (
                                    <>
                                      <CheckCheck className="w-3 h-3 text-emerald-400" />
                                      <span>Seen</span>
                                    </>
                                  ) : (
                                    <Check className="w-3 h-3" />
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Composer */}
                  <form
                    onSubmit={handleSend}
                    className="p-3 border-t border-white/8 bg-[#101015] flex items-end gap-2 shrink-0"
                  >
                    <textarea
                      rows={1}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend(e);
                        }
                      }}
                      placeholder={`Message ${activePartner.displayName}...`}
                      maxLength={2000}
                      className="flex-1 resize-none px-3.5 py-2.5 rounded-xl bg-[#18181F] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E11D48] max-h-28"
                    />
                    <button
                      type="submit"
                      disabled={sending || !draft.trim()}
                      aria-label="Send message"
                      className="min-w-[44px] min-h-[44px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white flex items-center justify-center gap-1.5 text-sm font-semibold transition-colors cursor-pointer shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </form>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
