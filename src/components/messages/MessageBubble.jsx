import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  Check, CheckCheck, Copy, Download, Forward, Globe, MoreHorizontal, Pencil, Reply, Trash2, Volume2, File as FileIcon,
} from 'lucide-react';
import { formatCurrency } from '../../utils/formatters';
import MessageReadAloudBar from './MessageReadAloudBar';

function BubbleTimestamp({ message, isMine, showStatus }) {
  const time = new Date(message.createdAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  return (
    <div className={`messages-bubble-timestamp mt-1 flex items-center justify-end gap-1 text-[11px] ${isMine ? 'text-emerald-100' : 'text-[var(--muted)]'}`}>
      {message.edited ? <span className="italic">Edited</span> : null}
      <span className="whitespace-nowrap">{time}</span>
      {

                                                                                }
      {isMine && showStatus ? (
        message.read ? <CheckCheck size={13} className="text-sky-200" /> : <Check size={13} />
      ) : null}
    </div>
  );
}

function ReplyPreview({ replyMessage, isMine }) {
  if (!replyMessage) return null;
  return (
    <div className={`mb-1.5 rounded-lg border-l-2 px-2 py-1 text-[12px] ${
      isMine ? 'border-emerald-200 bg-emerald-800/30 text-emerald-50' : 'border-[var(--green-600)] bg-[var(--green-50)] text-[var(--muted)]'
    }`}
    >
      <p className="font-semibold">{replyMessage.senderName}</p>
      <p className="truncate opacity-90">
        {replyMessage.deleted ? 'This message was deleted' : replyMessage.messageType === 'text' ? replyMessage.text : `📎 ${replyMessage.messageType}`}
      </p>
    </div>
  );
}

const MENU_ITEM_CLASS = 'flex w-full items-center gap-2 border-0 bg-transparent px-3 py-2 text-left text-[13px] text-[var(--text)] hover:bg-[var(--soft)]';
const MENU_ESTIMATED_WIDTH = 176;
const MENU_ESTIMATED_HEIGHT = 264;
const MENU_VIEWPORT_PADDING = 8;
const MENU_GAP = 6;
const MENU_SCROLL_CLOSE_THRESHOLD = 16;

function computeMenuPosition(buttonEl, menuEl, isMine) {
  if (!buttonEl || typeof window === 'undefined') return null;
  const rect = buttonEl.getBoundingClientRect();
  const menuWidth = menuEl?.offsetWidth || MENU_ESTIMATED_WIDTH;
  const menuHeight = menuEl?.offsetHeight || MENU_ESTIMATED_HEIGHT;

  const viewportWidth = window.visualViewport?.width || window.innerWidth;
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  const scrollContainer = buttonEl.closest('.messages-conversation-scroll');
  const scrollRect = scrollContainer?.getBoundingClientRect?.();

  const boundsTop = scrollRect
    ? Math.max(MENU_VIEWPORT_PADDING, scrollRect.top + MENU_VIEWPORT_PADDING)
    : MENU_VIEWPORT_PADDING;
  const boundsBottom = scrollRect
    ? Math.min(viewportHeight - MENU_VIEWPORT_PADDING, scrollRect.bottom - MENU_VIEWPORT_PADDING)
    : viewportHeight - MENU_VIEWPORT_PADDING;

  const rawLeft = isMine ? rect.right - menuWidth : rect.left;
  const maxLeft = Math.max(MENU_VIEWPORT_PADDING, viewportWidth - menuWidth - MENU_VIEWPORT_PADDING);
  const left = Math.min(Math.max(MENU_VIEWPORT_PADDING, rawLeft), maxLeft);

  const spaceBelow = boundsBottom - rect.bottom;
  const spaceAbove = rect.top - boundsTop;
  const openAbove = spaceBelow < menuHeight + MENU_GAP && spaceAbove > spaceBelow;
  const rawTop = openAbove ? rect.top - menuHeight - MENU_GAP : rect.bottom + MENU_GAP;
  const maxTop = Math.max(boundsTop, boundsBottom - menuHeight);
  const top = Math.min(Math.max(boundsTop, rawTop), maxTop);

  return { top, left, openAbove };
}

export default function MessageBubble({
  message, isMine, replyMessage, showStatus, onReply, onEdit, onDelete, onForward, onCopy, translation, onToggleTranslate,
  showProductContext = false, speech = null, onReadAloud = null, onTranslateToLanguage = null,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState(null);
  const menuButtonRef = useRef(null);
  const menuRef = useRef(null);
  const isSystem = message.messageType === 'system' || message.senderRole === 'system';

  useLayoutEffect(() => {
    if (!menuOpen || !menuButtonRef.current) return undefined;
    const updatePosition = () => {
      const next = computeMenuPosition(menuButtonRef.current, menuRef.current, isMine);
      if (next) setMenuPosition(next);
    };

    updatePosition();
    const frame = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(frame);
  }, [menuOpen, isMine]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const scrollContainer = menuButtonRef.current?.closest('.messages-conversation-scroll') || null;
    const openedScrollTop = scrollContainer?.scrollTop ?? window.scrollY;
    const reposition = () => {
      const next = computeMenuPosition(menuButtonRef.current, menuRef.current, isMine);
      if (next) setMenuPosition(next);
    };
    const handlePointerDown = (event) => {
      if (menuRef.current?.contains(event.target) || menuButtonRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    const handleScroll = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      const currentScrollTop = scrollContainer?.scrollTop ?? window.scrollY;
      if (Math.abs(currentScrollTop - openedScrollTop) > MENU_SCROLL_CLOSE_THRESHOLD) {
        setMenuOpen(false);
        return;
      }
      reposition();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', reposition);
    window.visualViewport?.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', reposition);
      window.visualViewport?.removeEventListener('resize', reposition);
    };
  }, [menuOpen, isMine]);

  const handleToggleMenu = (event) => {
    event.stopPropagation();
    setMenuOpen((open) => {
      if (open) return false;
      const next = computeMenuPosition(menuButtonRef.current, menuRef.current, isMine);
      if (next) setMenuPosition(next);
      return true;
    });
  };
  const donationContextIsMine = isMine && !isSystem;
  const canTranslate = Boolean(!isSystem && !message.deleted && message.messageType === 'text' && message.text?.trim());
  const canReadAloud = Boolean(!isSystem && !message.deleted && message.messageType === 'text' && message.text?.trim() && onReadAloud);
  const isReadAloudOpen = Boolean(canReadAloud && speech?.openMessageId === message.id);
  const showTranslation = Boolean(translation?.visible);
  const productInquiryPreview = message.productContext ? (
    <div className={`flex items-center gap-2 rounded-xl px-2 py-1.5 ${isMine ? 'bg-emerald-800/40' : 'bg-[var(--panel)]'}`}>
      {message.productContext.imageUrl ? (
        <img src={message.productContext.imageUrl} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
      ) : null}
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wide opacity-70">Product inquiry</p>
        <p className="truncate text-[12px] font-medium">{message.productContext.productName}</p>
        <p className="truncate text-[10px] opacity-75">
          {[message.productContext.category, message.productContext.farmerName].filter(Boolean).join(' · ')}
        </p>
        <p className="truncate text-[10px] opacity-75">
          {message.productContext.price != null ? `${formatCurrency(message.productContext.price)} / ${message.productContext.unit || 'unit'} · ` : ''}
          {message.productContext.availableQuantity != null ? `${message.productContext.availableQuantity} ${message.productContext.unit || 'available'} at inquiry` : 'Availability recorded'}
        </p>
      </div>
    </div>
  ) : null;

  if (message.deleted) {
    return (
      <div className={`flex ${isMine ? 'justify-end' : 'justify-start'} px-1`}>
        <p className="rounded-3xl bg-[var(--soft)] px-4 py-2.5 text-[13px] italic text-[var(--muted)]">This message was deleted</p>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className={`messages-bubble-row group relative flex flex-col px-1 ${menuOpen ? 'z-30' : ''}`}
    >
      <div className={`flex items-end gap-1.5 ${isSystem ? 'justify-center' : isMine ? 'justify-end' : 'justify-start'}`}>
        {!isMine && !isSystem ? <div className="hidden w-6 shrink-0 sm:block" /> : null}

        <div className={`relative ${isSystem ? 'w-full max-w-[90%] sm:max-w-[75%]' : 'max-w-[calc(100%-2.5rem)] sm:max-w-[75%] lg:max-w-[68%]'}`}>
        <div className={`messages-bubble relative rounded-3xl px-4 py-2.5 shadow-sm ${
          isSystem
            ? 'rounded-xl border border-[var(--line)] bg-[var(--panel)] text-center text-[var(--muted)]'
            : isMine
            ? 'rounded-br-lg bg-[var(--green-800)] text-white'
            : 'rounded-bl-lg border border-[var(--line)] bg-[var(--soft)] text-[var(--text)]'
        }`}
        >
          {isSystem ? <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--green-700)]">HarvestLink update</p> : null}
          <ReplyPreview replyMessage={replyMessage} isMine={isMine} />

          {productInquiryPreview && message.productContext.productId ? (
            <Link
              to={`/products/${message.productContext.productId}`}
              state={{ productContext: message.productContext }}
              aria-label={`View product ${message.productContext.productName || 'listing'}`}
              className="messages-bubble-product-link mb-1.5 block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
            >
              {productInquiryPreview}
            </Link>
          ) : productInquiryPreview ? <div className="mb-1.5">{productInquiryPreview}</div> : null}

          {showProductContext && message.donationContext ? (
            <div className={`mb-1.5 flex items-start gap-2 rounded-xl px-2 py-1.5 text-left ${donationContextIsMine ? 'bg-emerald-800/40' : 'border border-[var(--line)] bg-[var(--panel)]'}`}>
              {message.donationContext.imageUrl ? (
                <img src={message.donationContext.imageUrl} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover" />
              ) : null}
              <div className="min-w-0">
                <p className={`text-[10px] font-semibold uppercase tracking-wide ${donationContextIsMine ? 'text-emerald-100' : 'text-[var(--green-700)]'}`}>Donation inquiry</p>
                <p className={`truncate text-[12px] font-medium ${donationContextIsMine ? 'text-white' : 'text-[var(--text)]'}`}>{message.donationContext.donationName}</p>
                <p className={`truncate text-[10px] ${donationContextIsMine ? 'text-emerald-100' : 'text-[var(--text-secondary)]'}`}>
                  {[message.donationContext.farmerName, message.donationContext.location].filter(Boolean).join(' · ')}
                </p>
                <p className={`truncate text-[10px] ${donationContextIsMine ? 'text-emerald-100' : 'text-[var(--text-secondary)]'}`}>
                  {message.donationContext.availableQuantity != null
                    ? `${message.donationContext.availableQuantity} ${message.donationContext.unit || 'units'} available at inquiry`
                    : 'Availability recorded'}
                </p>
                {message.donationContext.description ? (
                  <p className={`line-clamp-2 whitespace-pre-wrap text-[10px] ${donationContextIsMine ? 'text-emerald-100' : 'text-[var(--text-secondary)]'}`}>{message.donationContext.description}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {message.messageType === 'image' && message.imageUrl ? (
            <a href={message.imageUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl">
              <img src={message.imageUrl} alt="Attachment" className="max-h-64 w-full object-cover transition-transform duration-200 hover:scale-[1.02]" />
            </a>
          ) : null}

          {message.messageType === 'file' && message.fileUrl ? (
            <a
              href={message.fileUrl}
              target="_blank"
              rel="noreferrer"
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 ${isMine ? 'bg-emerald-800/40' : 'bg-[var(--panel)] border border-[var(--line)]'}`}
            >
              <FileIcon size={20} className={isMine ? 'text-emerald-100' : 'text-[var(--muted)]'} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{message.fileName || 'Attachment'}</span>
              <Download size={15} className={isMine ? 'text-emerald-100' : 'text-[var(--muted)]'} />
            </a>
          ) : null}

          {message.text ? (
            <p className={`whitespace-pre-wrap break-words text-[15px] leading-relaxed ${message.messageType !== 'text' ? 'mt-1.5' : ''}`}>
              {message.text}
            </p>
          ) : null}

          {showTranslation ? (
            <div className={`mt-1.5 border-t pt-1.5 ${isMine ? 'border-emerald-200/35' : 'border-[var(--line)]'}`}>
              <p className={`flex items-center gap-1 text-[11px] font-medium ${isMine ? 'text-emerald-100/90' : 'text-[var(--muted)]'}`}>
                <Globe size={11} /> {translation.sourceLanguage ? `Translated from ${translation.sourceLanguage}` : 'Translated'}
              </p>
              <p className={`mt-0.5 text-[13px] italic leading-relaxed ${isMine ? 'text-white' : 'text-[var(--muted)]'}`}>
                {translation.loading ? 'Translating…' : translation.error ? 'Translation unavailable.' : translation.text}
              </p>
              {!translation.loading && !translation.error ? (
                <button
                  type="button"
                  onClick={() => onToggleTranslate(message)}
                  className={`mt-1 border-0 bg-transparent p-0 text-[11px] font-medium hover:underline ${isMine ? 'text-emerald-100' : 'text-[var(--green-700)]'}`}
                >
                  Show original
                </button>
              ) : !translation.loading && translation.error ? (
                <div className="mt-1 flex items-center gap-3">
                  {onTranslateToLanguage ? (
                    <button
                      type="button"
                      onClick={() => onTranslateToLanguage(message, translation.lang)}
                      className={`border-0 bg-transparent p-0 text-[11px] font-medium hover:underline ${isMine ? 'text-emerald-100' : 'text-[var(--green-700)]'}`}
                    >
                      Retry
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onToggleTranslate(message)}
                    className={`border-0 bg-transparent p-0 text-[11px] font-medium hover:underline ${isMine ? 'text-emerald-100/80' : 'text-[var(--muted)]'}`}
                  >
                    Hide
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <BubbleTimestamp message={message} isMine={isMine && !isSystem} showStatus={showStatus && !isSystem} />
        </div>

        {!isSystem ? (
        <div className={`absolute top-1/2 -translate-y-1/2 transition-opacity duration-150 ${menuOpen ? 'z-30 opacity-100' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 [@media(hover:none)]:opacity-100'} ${isMine ? '-left-8' : '-right-8'}`}>
          <button
            ref={menuButtonRef}
            type="button"
            aria-label="Message actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleToggleMenu}
            className="flex h-7 w-7 touch-manipulation items-center justify-center rounded-full border-0 bg-[var(--panel)] p-0 text-[var(--muted)] shadow-sm ring-1 ring-[var(--line)] hover:text-[var(--text)]"
          >
            <MoreHorizontal size={15} />
          </button>
          {menuOpen && typeof document !== 'undefined' ? createPortal(
            <motion.div
              ref={menuRef}
              role="menu"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.12 }}
              style={menuPosition ? { top: `${menuPosition.top}px`, left: `${menuPosition.left}px` } : { top: '-9999px', left: '-9999px' }}
              className="fixed z-[9999] max-h-[min(70dvh,320px)] w-44 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--surface-elevated)] py-1 shadow-lg"
            >
              <button type="button" role="menuitem" onClick={() => { onReply(message); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                <Reply size={14} /> Reply
              </button>
              {canTranslate ? (
                <button type="button" role="menuitem" onClick={() => { onToggleTranslate(message); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                  <Globe size={14} /> {showTranslation ? 'Show original' : 'Translate'}
                </button>
              ) : null}
              {message.messageType === 'text' ? (
                <button type="button" role="menuitem" onClick={() => { onCopy(message); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                  <Copy size={14} /> Copy
                </button>
              ) : null}
              <button type="button" role="menuitem" onClick={() => { onForward(message); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                <Forward size={14} /> Forward
              </button>
              {canReadAloud ? (
                <button type="button" role="menuitem" onClick={() => { onReadAloud(message.id); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                  <Volume2 size={14} /> Read Aloud
                </button>
              ) : null}
              {isMine && message.messageType === 'text' ? (
                <button type="button" role="menuitem" onClick={() => { onEdit(message); setMenuOpen(false); }} className={MENU_ITEM_CLASS}>
                  <Pencil size={14} /> Edit
                </button>
              ) : null}
              {isMine ? (
                <button type="button" role="menuitem" onClick={() => { onDelete(message); setMenuOpen(false); }} className={`${MENU_ITEM_CLASS} text-[var(--red-700)] hover:bg-[var(--red-100)]`}>
                  <Trash2 size={14} /> Delete
                </button>
              ) : null}
            </motion.div>,
            document.body,
          ) : null}
        </div>
        ) : null}
        </div>
      </div>
      {isReadAloudOpen ? (
        <div className={`mt-1 flex ${isMine ? 'justify-end' : 'justify-start sm:pl-[30px]'}`}>
          <MessageReadAloudBar
            key={message.id}
            message={message}
            isMine={isMine}
            translation={translation}
            speech={speech}
            onTranslateToLanguage={onTranslateToLanguage}
          />
        </div>
      ) : null}
    </motion.div>
  );
}
