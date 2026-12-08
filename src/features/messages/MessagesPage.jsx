import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Forward, Loader2, X } from 'lucide-react';
import AppShell from '../../components/layout/AppShell';
import ConversationList from '../../components/messages/ConversationList';
import ChatHeader from '../../components/messages/ChatHeader';
import ProductContextCard from '../../components/messages/ProductContextCard';
import DonationContextCard from '../../components/messages/DonationContextCard';
import OrderContextCard from '../../components/messages/OrderContextCard';
import MessageBubble from '../../components/messages/MessageBubble';
import MessageInput from '../../components/messages/MessageInput';
import TypingIndicator from '../../components/messages/TypingIndicator';
import { StartConversationState, NoConversationSelectedState } from '../../components/messages/ChatEmptyState';
import { useAuth } from '../auth/AuthContext';
import { useChatTyping } from '../../hooks/useChatTyping';
import { useMessageSpeech } from '../../hooks/useMessageSpeech';
import { getUserById } from '../../services/authService';
import { getOrderById } from '../../services/orderService';
import {
  deleteMessage, editMessage, getDirectMessages, getDirectThreads, markDirectThreadRead, sendDirectMessage,
} from '../../services/messageService';
import { uploadChatAttachment } from '../../services/uploadService';
import { MESSAGE_TRANSLATION_LANGUAGES, translateText } from '../../services/translateService';
import { getInitials } from '../../utils/formatters';
import { getListingContextMessageIds } from '../../utils/messageListingContext';
import { detectMessageLanguage } from '../../utils/messageSpeech';
import { getNavItemsForRole } from '../../utils/navItemsByRole';
import { supabase } from '../../lib/supabaseClient';

const LIST_POLL_MS = 4000;
const MESSAGE_POLL_MS = 3000;
const PAGE_SIZE = 30;

function pinnedStorageKey(userId) {
  return `harvestlink_pinned_threads_${userId}`;
}

function loadPinnedKeys(userId) {
  try {
    const raw = localStorage.getItem(pinnedStorageKey(userId));
    const keys = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(keys)) return new Set();
    const pinnedKey = keys.filter((key) => typeof key === 'string').at(-1);
    return pinnedKey ? new Set([pinnedKey]) : new Set();
  } catch {
    return new Set();
  }
}

function savePinnedKeys(userId, keys) {
  try {
    localStorage.setItem(pinnedStorageKey(userId), JSON.stringify([...keys]));
  } catch {

  }
}

function dateSeparatorLabel(dateIso) {
  const date = new Date(dateIso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const isSameDay = (a, b) => a.toDateString() === b.toDateString();

  if (isSameDay(date, today)) return 'Today';
  if (isSameDay(date, yesterday)) return 'Yesterday';
  const daysAgo = Math.floor((today.setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (daysAgo < 7) return date.toLocaleDateString('en-US', { weekday: 'long' });
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}




function mergeMessages(existing, incoming) {
  const byId = new Map(existing.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

export default function MessagesPage() {
  const { orderId, userId: directUserId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser } = useAuth();
  const navItems = getNavItemsForRole(currentUser.role);

  const [threads, setThreads] = useState([]);
  const [isLoadingThreads, setIsLoadingThreads] = useState(true);
  const [threadsUnavailable, setThreadsUnavailable] = useState(false);
  const [threadRetry, setThreadRetry] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [pinnedKeys, setPinnedKeys] = useState(() => loadPinnedKeys(currentUser.id));





  const [orderContext, setOrderContext] = useState({ key: null, order: null, otherPartyId: null, notFound: false });
  useEffect(() => {
    if (!orderId) return undefined;
    let cancelled = false;
    getOrderById(orderId).then((order) => {
      if (cancelled) return;
      const isBuyer = currentUser.id === order.buyerId;
      const isFarmer = currentUser.role === 'farmer' && currentUser.id === order.farmerId;
      if (!isBuyer && !isFarmer) {
        setOrderContext({
          key: orderId, order: null, otherPartyId: null, notFound: true,
        });
        return;
      }
      setOrderContext({
        key: orderId, order, otherPartyId: isFarmer ? order.buyerId : order.farmerId, notFound: false,
      });
    }).catch(() => {
      if (!cancelled) setOrderContext({
        key: orderId, order: null, otherPartyId: null, notFound: true,
      });
    });
    return () => { cancelled = true; };
  }, [orderId, currentUser.id, currentUser.role]);

  const isResolvingOrder = Boolean(orderId) && orderContext.key !== orderId;
  const orderNotFound = Boolean(orderId) && orderContext.key === orderId && orderContext.notFound;
  const otherPartyId = orderId ? (orderContext.key === orderId ? orderContext.otherPartyId : null) : directUserId;
  const pinnedOrder = orderId && orderContext.key === orderId ? orderContext.order : null;
  const hasActiveThread = Boolean(otherPartyId) || isResolvingOrder;
  const activeKey = otherPartyId ? `direct-${otherPartyId}` : null;
  const messagesScopeKey = otherPartyId ? `${otherPartyId}:${location.key}` : null;

  const [messages, setMessages] = useState([]);
  const [messagesLoadedFor, setMessagesLoadedFor] = useState(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messagesUnavailable, setMessagesUnavailable] = useState(false);
  const [messagesUnavailableReason, setMessagesUnavailableReason] = useState('');
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [threadDetail, setThreadDetail] = useState({ key: null, otherParty: null, notFound: false });
  const otherParty = threadDetail.key === otherPartyId ? threadDetail.otherParty : null;
  const directThreadNotFound = otherPartyId && threadDetail.key === otherPartyId && threadDetail.notFound;
  const threadNotFound = orderNotFound || directThreadNotFound;

  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const [conversationOrderState, setConversationOrderState] = useState({ key: null, orders: [], error: '' });



  const [targetLang, setTargetLang] = useState('en');
  const [translations, setTranslations] = useState({});
  const [autoTranslate, setAutoTranslate] = useState(false);
  const translationRequestTokensRef = useRef({});
  const translationInputs = JSON.stringify(messages
    .filter((message) => message.senderId !== currentUser.id && message.messageType === 'text' && message.text)
    .map(({ id, text }) => ({ id, text })));

  useEffect(() => {
    if (!autoTranslate) return undefined;
    let cancelled = false;
    // Translate newest messages first sequentially to avoid bursting browser IP rate limits.
    const queue = JSON.parse(translationInputs).reverse();
    const translateSequentially = async () => {
      while (queue.length && !cancelled) {
        const message = queue.shift();
        const detectedSource = detectMessageLanguage(message.text);
        setTranslations((previous) => ({
          ...previous,
          [message.id]: { visible: true, loading: true, lang: targetLang },
        }));
        const startedAt = Date.now();
        const result = await translateText(message.text, targetLang, {
          sourceLang: detectedSource !== targetLang ? detectedSource : 'auto',
        });
        if (cancelled) return;
        const sourceLanguage = MESSAGE_TRANSLATION_LANGUAGES.find((language) => language.value === result?.detectedSourceLang)?.label.split(' (')[0] || null;
        setTranslations((previous) => ({
          ...previous,
          [message.id]: result
            ? { visible: true, loading: false, lang: targetLang, text: result.translated, sourceLanguage, detectedSourceLang: result.detectedSourceLang || null }
            : { visible: true, loading: false, lang: targetLang, error: true },
        }));
        // Add a brief pause only after network fetches (instant localStorage cache hits skip delay).
        if (queue.length && !cancelled && Date.now() - startedAt > 40) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }
    };
    void translateSequentially();
    return () => { cancelled = true; };
  }, [autoTranslate, targetLang, translationInputs]);

  const messageListRef = useRef(null);
  const bottomRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const pendingScrollRestoreRef = useRef(null);
  const lastMessageIdRef = useRef(null);
  const needsInitialScrollRef = useRef(true);


  useEffect(() => {
    let cancelled = false;
    const reload = async () => {
      try {
        const nextThreads = await getDirectThreads();
        if (!cancelled) {
          setThreads(nextThreads);
          setThreadsUnavailable(false);
        }
      } catch {
        if (!cancelled) setThreadsUnavailable(true);
      } finally {
        if (!cancelled) setIsLoadingThreads(false);
      }
    };
    reload();
    const interval = setInterval(reload, LIST_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [threadRetry]);

  const combinedThreads = useMemo(() => threads.map((thread) => ({
    key: `direct-${thread.otherUserId}`,
    to: `/messages/direct/${thread.otherUserId}`,
    name: thread.otherUserName,
    subtitle: thread.otherUserRole ? `${thread.otherUserVerified ? 'Verified ' : ''}${thread.otherUserRole[0].toUpperCase()}${thread.otherUserRole.slice(1)}` : null,
    avatarUrl: thread.otherUserAvatarUrl,
    lastActiveAt: thread.otherUserLastActiveAt,
    lastMessage: thread.lastMessage,
    lastMessageAt: thread.lastMessage?.createdAt,
    unreadCount: thread.unreadCount,
    lastOrder: thread.lastOrder,
    completedOrder: thread.completedOrder,
    conversationId: thread.conversationId,
  })).sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()), [threads]);
  const activeThread = combinedThreads.find((thread) => thread.key === activeKey);
  const canSeeProductRecommendations = ['buyer', 'stakeholder'].includes(currentUser.role);
  const recommendationOrder = pinnedOrder?.status === 'completed'
    ? pinnedOrder
    : activeThread?.completedOrder;

  const togglePin = (key) => {
    setPinnedKeys((current) => {
      const next = current.has(key) ? new Set() : new Set([key]);
      savePinnedKeys(currentUser.id, next);
      return next;
    });
  };


  useEffect(() => {
    if (!otherPartyId) return undefined;
    let cancelled = false;
    getUserById(otherPartyId).then((profile) => {
      if (!cancelled) setThreadDetail({ key: otherPartyId, otherParty: profile, notFound: false });
    }).catch(() => {
      if (!cancelled) setThreadDetail({ key: otherPartyId, otherParty: null, notFound: true });
    });
    return () => { cancelled = true; };
  }, [otherPartyId]);

  useEffect(() => {
    if (threadNotFound) navigate('/messages', { replace: true });
  }, [threadNotFound, navigate]);






  useEffect(() => {
    if (!otherPartyId || threadNotFound) return undefined;
    let cancelled = false;
    isNearBottomRef.current = true;
    needsInitialScrollRef.current = true;
    lastMessageIdRef.current = null;
    pendingScrollRestoreRef.current = null;
    loadingOlderRef.current = false;

    const reload = async (isFirstLoad) => {
      if (isFirstLoad) {
        setIsLoadingMessages(true);
        setMessages([]);
        setHasMoreOlder(false);
        setMessagesUnavailable(false);
        setMessagesUnavailableReason('');
      }
      try {
        const result = await getDirectMessages(otherPartyId, { limit: PAGE_SIZE });
        if (cancelled) return;
        setMessages((current) => (isFirstLoad ? result.messages : mergeMessages(current, result.messages)));
        setMessagesLoadedFor(messagesScopeKey);
        if (isFirstLoad) setHasMoreOlder(result.hasMore);
        setMessagesUnavailable(false);
        setMessagesUnavailableReason('');
        markDirectThreadRead(otherPartyId).catch(() => {});
      } catch (error) {
        if (!cancelled) {
          setMessagesUnavailable(true);
          setMessagesUnavailableReason(error.code === 'MESSAGING_MIGRATION_REQUIRED'
            ? error.message
            : 'Messages are temporarily unavailable. Reconnecting…');
        }
      } finally {
        if (isFirstLoad && !cancelled) setIsLoadingMessages(false);
      }
    };

    reload(true);
    const interval = setInterval(() => reload(false), MESSAGE_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [otherPartyId, messagesScopeKey, threadNotFound]);


  useLayoutEffect(() => {
    const container = messageListRef.current;
    if (!container) return;

    if (pendingScrollRestoreRef.current) {
      const { prevScrollHeight, prevScrollTop } = pendingScrollRestoreRef.current;
      pendingScrollRestoreRef.current = null;
      container.scrollTop = Math.max(0, container.scrollHeight - prevScrollHeight + prevScrollTop);
      return;
    }

    const latestId = messages.length ? messages[messages.length - 1].id : null;
    if (needsInitialScrollRef.current && latestId) {
      needsInitialScrollRef.current = false;
      lastMessageIdRef.current = latestId;
      container.scrollTop = container.scrollHeight;
      return;
    }

    if (latestId && latestId !== lastMessageIdRef.current) {
      lastMessageIdRef.current = latestId;
      if (isNearBottomRef.current) {
        container.scrollTop = container.scrollHeight;
      }
    }
  }, [messages]);

  const handleScroll = async () => {
    const container = messageListRef.current;
    if (!container) return;
    isNearBottomRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < 120;

    if (container.scrollTop < 80 && hasMoreOlder && !loadingOlderRef.current && messages.length) {
      loadingOlderRef.current = true;
      setIsLoadingOlder(true);
      const before = messages[0].createdAt;
      try {
        const result = await getDirectMessages(otherPartyId, { before, limit: PAGE_SIZE });
        if (result.messages.length && messageListRef.current) {
          pendingScrollRestoreRef.current = {
            prevScrollHeight: messageListRef.current.scrollHeight,
            prevScrollTop: messageListRef.current.scrollTop,
          };
          setMessages((current) => mergeMessages(current, result.messages));
        }
        setHasMoreOlder(result.hasMore);
      } finally {
        loadingOlderRef.current = false;
        setIsLoadingOlder(false);
      }
    }
  };

  const productContext = location.state?.productContext || null;
  const donationContext = location.state?.donationContext || null;
  const initialMessage = location.state?.initialMessage || '';
  const suggestedMessages = Array.isArray(location.state?.suggestedMessages) ? location.state.suggestedMessages : [];
  const inquiryKey = `${directUserId || ''}:${productContext?.productId || ''}:${donationContext?.donationId || ''}`;
  const [sentInquiryKey, setSentInquiryKey] = useState(null);
  const inquiryProductContext = sentInquiryKey === inquiryKey ? null : productContext;
  const inquiryDonationContext = sentInquiryKey === inquiryKey ? null : donationContext;

  const otherPartyName = otherParty ? (otherParty.name || otherParty.organizationName || otherParty.farmName) : '';
  const conversationOrderIds = useMemo(() => [...new Set([
    pinnedOrder?.id,
    ...[...messages].reverse().map((message) => message.contextOrderId),
    activeThread?.lastOrder?.id,
  ].filter((id) => typeof id === 'string' && id))], [pinnedOrder?.id, messages, activeThread?.lastOrder?.id]);
  const conversationOrdersKey = conversationOrderIds.join(':');
  const latestListingMessage = useMemo(
    () => [...messages].reverse().find((message) => message.productContext || message.donationContext) || null,
    [messages],
  );
  const listingContextMessageIds = useMemo(() => getListingContextMessageIds(messages), [messages]);
  const activeListingMessage = inquiryProductContext || inquiryDonationContext ? null : latestListingMessage;
  const conversationProductContext = inquiryProductContext || activeListingMessage?.productContext || null;
  const conversationDonationContext = inquiryDonationContext || activeListingMessage?.donationContext || null;

  useEffect(() => {
    if (!conversationOrderIds.length) {
      return undefined;
    }

    let cancelled = false;
    const refresh = async () => {
      const results = await Promise.all(conversationOrderIds.map(async (id) => {
        try {
          return { order: await getOrderById(id), error: false };
        } catch {
          return { order: null, error: true };
        }
      }));
      if (cancelled) return;
      const orders = results.map((result) => result.order).filter(Boolean);
      setConversationOrderState({
        key: conversationOrdersKey,
        orders,
        error: results.some((result) => result.error) ? 'Some linked order activity could not be loaded.' : '',
      });
    };

    refresh();
    const interval = setInterval(refresh, 4000);
    const channels = conversationOrderIds.map((id) => supabase
      .channel(`message-order-context-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}` }, refresh)
      .subscribe());
    return () => {
      cancelled = true;
      clearInterval(interval);
      channels.forEach((channel) => supabase.removeChannel(channel));
    };
  }, [conversationOrderIds, conversationOrdersKey]);

  const conversationOrders = conversationOrderState.key === conversationOrdersKey
    ? conversationOrderState.orders
    : [pinnedOrder || activeThread?.lastOrder].filter(Boolean);
  const conversationOrder = conversationOrders[0] || null;
  const openedOrderIsParticipantOrder = pinnedOrder
    && [pinnedOrder.buyerId, pinnedOrder.farmerId].includes(currentUser.id);
  const explicitlyOpenedOrder = openedOrderIsParticipantOrder ? pinnedOrder : null;
  const orderContextsLoaded = messagesLoadedFor === messagesScopeKey
    && (!conversationOrderIds.length || conversationOrderState.key === conversationOrdersKey);
  const participantOrders = (orderContextsLoaded ? conversationOrders : explicitlyOpenedOrder ? [explicitlyOpenedOrder] : []).filter((order) => (
    order?.id && [order.buyerId, order.farmerId].includes(currentUser.id)
  ));
  const currentTransactionId = explicitlyOpenedOrder?.id || activeThread?.lastOrder?.id || conversationOrderIds[0];
  const currentTransaction = participantOrders.find((order) => order.id === currentTransactionId) || null;
  const currentTrackingOrder = currentTransaction;
  const { isOtherTyping, notifyTyping, notifyStoppedTyping } = useChatTyping(otherPartyId);
  const messageSpeech = useMessageSpeech(activeKey);

  useEffect(() => {
    if (!otherPartyId || threadNotFound) return undefined;
    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await getDirectMessages(otherPartyId, { limit: PAGE_SIZE });
        if (cancelled) return;
        setMessages((current) => mergeMessages(current, result.messages));
        setMessagesUnavailable(false);
      } catch {
        if (!cancelled) setMessagesUnavailable(true);
      }
    };
    const channel = supabase
      .channel(`direct-messages-${currentUser.id}-${otherPartyId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `sender_id=eq.${otherPartyId}`,
      }, refresh)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [otherPartyId, currentUser.id, threadNotFound]);


  const refreshMessages = async () => {
    const result = await getDirectMessages(otherPartyId, { limit: PAGE_SIZE });
    setMessages((current) => mergeMessages(current, result.messages));
  };

  const handleSendText = async (text, productContextOverride = null) => {
    if (editingMessage) {
      if (messageSpeech.openMessageId === editingMessage.id || messageSpeech.playback.speakingMessageId === editingMessage.id) {
        messageSpeech.stop({ clearCache: true });
      }
      await editMessage(editingMessage.id, text);
      setEditingMessage(null);
      await refreshMessages();
      return;
    }
    const messageProductContext = productContextOverride || inquiryProductContext;
    await sendDirectMessage(otherPartyId, text, {
      ...(replyingTo ? { replyToId: replyingTo.id } : {}),
      ...(messageProductContext ? { productContext: messageProductContext } : {}),
      ...(inquiryDonationContext ? { donationContext: inquiryDonationContext } : {}),
    });
    if (inquiryProductContext || inquiryDonationContext) {
      setSentInquiryKey(inquiryKey);
      navigate(location.pathname, { replace: true, state: null });
    }
    isNearBottomRef.current = true;
    await refreshMessages();
  };

  const handleSendAttachment = async (file, caption) => {
    const isImage = file.type.startsWith('image/');
    const url = await uploadChatAttachment(file, currentUser.id);
    await sendDirectMessage(otherPartyId, caption, {
      messageType: isImage ? 'image' : 'file',
      imageUrl: isImage ? url : undefined,
      fileUrl: isImage ? undefined : url,
      fileName: isImage ? undefined : file.name,
      ...(replyingTo ? { replyToId: replyingTo.id } : {}),
      ...(inquiryProductContext ? { productContext: inquiryProductContext } : {}),
      ...(inquiryDonationContext ? { donationContext: inquiryDonationContext } : {}),
    });
    if (inquiryProductContext || inquiryDonationContext) {
      setSentInquiryKey(inquiryKey);
      navigate(location.pathname, { replace: true, state: null });
    }
    isNearBottomRef.current = true;
    await refreshMessages();
  };

  const handleDelete = async (message) => {
    if (messageSpeech.openMessageId === message.id || messageSpeech.playback.speakingMessageId === message.id) {
      messageSpeech.close();
    }
    await deleteMessage(message.id);
    setMessages((current) => current.map((entry) => (entry.id === message.id ? { ...entry, deleted: true, text: '' } : entry)));
  };

  const handleCopy = (message) => {
    navigator.clipboard?.writeText(message.text).catch(() => {});
  };

  const handleTranslateToLanguage = async (message, requestedLang, sourceLangHint = null) => {
    const lang = requestedLang || targetLang;
    if (messageSpeech.playback.speakingMessageId === message.id) {
      messageSpeech.stop({ clearCache: true });
    }
    const nextToken = (translationRequestTokensRef.current[message.id] || 0) + 1;
    translationRequestTokensRef.current[message.id] = nextToken;

    const existing = translations[message.id];
    if (existing?.lang === lang && existing.text && !existing.error) {
      setTranslations((previous) => ({ ...previous, [message.id]: { ...existing, visible: true, manual: true } }));
      return;
    }

    const detectedSource = sourceLangHint || detectMessageLanguage(message.text);
    setTranslations((previous) => ({ ...previous, [message.id]: { visible: true, loading: true, lang, manual: true } }));
    const result = await translateText(message.text, lang, {
      sourceLang: detectedSource && detectedSource !== lang ? detectedSource : 'auto',
    });
    if (translationRequestTokensRef.current[message.id] !== nextToken) return;
    const sourceLanguage = MESSAGE_TRANSLATION_LANGUAGES.find((language) => language.value === result?.detectedSourceLang)?.label.split(' (')[0] || null;
    setTranslations((previous) => ({
      ...previous,
      [message.id]: result
        ? { visible: true, loading: false, lang, manual: true, text: result.translated, sourceLanguage, detectedSourceLang: result.detectedSourceLang || null }
        : { visible: true, loading: false, lang, manual: true, error: true },
    }));
  };

  const handleToggleTranslate = async (message) => {
    if (messageSpeech.playback.speakingMessageId === message.id) {
      messageSpeech.stop({ clearCache: true });
    }
    const existing = translations[message.id];
    if (existing?.visible) {
      setTranslations((previous) => ({ ...previous, [message.id]: { ...existing, visible: false } }));
      return;
    }
    await handleTranslateToLanguage(message, targetLang);
  };

  const handleForwardTo = async (targetThread) => {
    const message = forwardingMessage;
    setForwardingMessage(null);
    if (!message) return;
    await sendDirectMessage(targetThread.key.replace('direct-', ''), message.text, {
      messageType: message.messageType,
      imageUrl: message.imageUrl || undefined,
      fileUrl: message.fileUrl || undefined,
      fileName: message.fileName || undefined,
    });
    navigate(targetThread.to);
  };

  const messagesById = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  return (
    <AppShell user={currentUser} navItems={navItems} title="Messages" fullBleed pageClassName="messages-page">
      <div className="messages-workspace flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--panel)] shadow-sm">
        <ConversationList
          threads={combinedThreads}
          activeKey={activeKey}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          pinnedKeys={pinnedKeys}
          onTogglePin={togglePin}
          isHiddenOnMobile={hasActiveThread}
          isLoading={isLoadingThreads}
          unavailable={threadsUnavailable}
          onRetry={() => { setIsLoadingThreads(true); setThreadRetry((value) => value + 1); }}
        />

        <div className={`messages-chat-panel flex min-w-0 flex-1 flex-col ${hasActiveThread ? 'flex' : 'hidden md:flex'}`}>
          {isResolvingOrder ? (
            <div className="flex flex-1 items-center justify-center text-[var(--muted)]">
              <Loader2 size={22} className="animate-spin" />
            </div>
          ) : hasActiveThread ? (
            <>
              <ChatHeader
                otherParty={otherParty}
                onBack={() => navigate('/messages')}
                isMobile
                activityOrder={currentTrackingOrder}
                returnTo={location.pathname}
                returnState={location.state}
                targetLang={targetLang}
                onTargetLangChange={(language) => {
                  messageSpeech.stop({ clearCache: true });
                  setTargetLang(language);
                  setAutoTranslate(true);
                }}
              />
              {!inquiryProductContext || currentUser.role === 'farmer' ? (
                <ProductContextCard
                  context={conversationProductContext}
                  allowUnavailableListing={currentUser.role === 'farmer' && currentUser.id === conversationProductContext?.farmerId}
                  farmerReviewPopup={currentUser.role === 'farmer' && currentUser.id === conversationProductContext?.farmerId}
                />
              ) : null}
              <div ref={messageListRef} onScroll={handleScroll} className="messages-conversation-scroll">
                <DonationContextCard
                  context={conversationDonationContext}
                  showListingLink={currentUser.role === 'stakeholder'}
                />
                <OrderContextCard
                  order={conversationOrder}
                  orders={currentTrackingOrder ? [currentTrackingOrder] : []}
                  recommendationOrder={recommendationOrder}
                  showRecommendations={canSeeProductRecommendations}
                  viewerRole={currentUser.role}
                  viewerId={currentUser.id}
                />
                {conversationOrderState.key === conversationOrdersKey && conversationOrderState.error ? (
                  <p className="mx-4 mt-2 text-[12px] text-[var(--muted)]" role="status">{conversationOrderState.error}</p>
                ) : null}

                <div className="messages-message-list flex-1 space-y-2 px-4 py-4">
                  {messagesUnavailable ? <p className="messages-inline-status py-1 text-center text-[11px] text-[var(--muted)]">{messagesUnavailableReason || 'Reconnecting…'}</p> : null}
                  {isLoadingOlder ? <p className="py-2 text-center text-[11px] text-[var(--muted)]">Loading earlier messages…</p> : null}
                  {isLoadingMessages && !messages.length ? (
                    <div className="flex h-full items-center justify-center gap-2 text-[13px] text-[var(--muted)]">
                      <Loader2 size={16} className="animate-spin" /> Loading messages…
                    </div>
                  ) : messagesUnavailable && !messages.length ? (
                    <p className="py-8 text-center text-[13px] text-[var(--muted)]">{messagesUnavailableReason || 'Couldn’t load messages. Reconnecting…'}</p>
                  ) : !messages.length ? (
                    <StartConversationState name={otherPartyName} />
                  ) : (
                    messages.map((message, index) => {
                      const previous = messages[index - 1];
                      const showDateSeparator = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
                      const isMine = message.senderId === currentUser.id;
                      const translation = translations[message.id];
                      const showTranslation = Boolean(translation?.visible && (translation.manual || translation.lang === targetLang));
                      const isLastMine = isMine && index === messages.map((m) => m.senderId).lastIndexOf(currentUser.id);

                      return (
                        <div key={message.id}>
                          {showDateSeparator ? (
                            <div className="messages-date-divider my-3 flex items-center justify-center">
                              <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-[11px] font-semibold text-[var(--muted)]">
                                {dateSeparatorLabel(message.createdAt)}
                              </span>
                            </div>
                          ) : null}
                          <MessageBubble
                            message={message}
                            isMine={isMine}
                            showStatus={isLastMine}
                            replyMessage={message.replyToId ? messagesById.get(message.replyToId) : null}
                            onReply={setReplyingTo}
                            onEdit={(m) => { setEditingMessage(m); setReplyingTo(null); }}
                            onDelete={handleDelete}
                            onForward={setForwardingMessage}
                            onCopy={handleCopy}
                            translation={showTranslation ? translation : null}
                            onToggleTranslate={handleToggleTranslate}
                            onTranslateToLanguage={handleTranslateToLanguage}
                            showProductContext={listingContextMessageIds.has(message.id)}
                            speech={messageSpeech}
                            onReadAloud={messageSpeech.openForMessage}
                          />
                        </div>
                      );
                    })
                  )}
                  <AnimatePresence>
                    {isOtherTyping ? <TypingIndicator name={otherPartyName} /> : null}
                  </AnimatePresence>
                  <div ref={bottomRef} />
                </div>
              </div>

              {editingMessage ? (
                <div className="flex items-center justify-between gap-2 border-t border-[var(--line)] bg-[var(--amber-100)] px-4 py-1.5 text-[12px] text-[var(--amber-700)]">
                  <span>Editing message</span>
                  <button type="button" onClick={() => setEditingMessage(null)} className="border-0 bg-transparent p-0 font-semibold text-[var(--amber-700)] hover:underline">Cancel</button>
                </div>
              ) : null}

              <MessageInput
                key={`${otherPartyId}:${inquiryKey}`}
                onSendText={handleSendText}
                onSendAttachment={handleSendAttachment}
                replyingTo={editingMessage ? null : replyingTo}
                onCancelReply={() => setReplyingTo(null)}
                onTyping={notifyTyping}
                onStoppedTyping={notifyStoppedTyping}
                initialDraft={initialMessage}
                speechLanguage={targetLang}
                suggestedMessages={inquiryProductContext || inquiryDonationContext ? suggestedMessages : []}
                productContext={['buyer', 'stakeholder'].includes(currentUser.role) ? conversationProductContext : null}
                onRemoveProductContext={inquiryProductContext
                  ? () => navigate(location.pathname, { replace: true, state: { ...location.state, productContext: null } })
                  : undefined}
              />
            </>
          ) : (
            <NoConversationSelectedState />
          )}
        </div>
      </div>

      <AnimatePresence>
        {forwardingMessage ? (
          <ForwardModal
            threads={combinedThreads.filter((thread) => thread.key !== activeKey)}
            onClose={() => setForwardingMessage(null)}
            onForwardTo={handleForwardTo}
          />
        ) : null}
      </AnimatePresence>
    </AppShell>
  );
}

function ForwardModal({ threads, onClose, onForwardTo }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-2xl bg-[var(--surface-elevated)] shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <p className="flex items-center gap-2 text-[14px] font-bold text-[var(--text)]"><Forward size={16} /> Forward to</p>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--text)]"
          >
            <X size={18} />
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto p-2">
          {threads.length ? threads.map((thread) => (
            <button
              key={thread.key}
              type="button"
              onClick={() => onForwardTo(thread)}
              className="flex w-full items-center gap-3 rounded-xl border-0 bg-transparent px-3 py-2 text-left hover:bg-[var(--soft)]"
            >
              <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-[var(--green-100)] text-[12px] font-semibold text-[var(--green-800)]">
                {thread.avatarUrl ? <img src={thread.avatarUrl} alt="" className="h-full w-full object-cover" /> : getInitials(thread.name)}
              </span>
              <span className="text-[13px] font-semibold text-[var(--text)]">{thread.name}</span>
            </button>
          )) : <p className="px-3 py-6 text-center text-[13px] text-[var(--muted)]">No other conversations yet.</p>}
        </div>
      </motion.div>
    </motion.div>
  );
}
