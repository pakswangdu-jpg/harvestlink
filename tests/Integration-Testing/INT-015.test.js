import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000015';
const BUYER_ID = '20000000-0000-4000-8000-000000000015';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000015';
const CONVERSATION_ID = '70000000-0000-4000-8000-000000000015';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
  last_active_at: '2026-12-03T08:00:00.000Z',
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  municipality: 'Mandaue City',
  verification_status: 'verified',
  account_status: 'active',
  avatar_url: null,
  last_active_at: '2026-12-03T08:05:00.000Z',
};

const db = {
  profiles: [farmerProfile, buyerProfile],
  products: [],
  orders: [],
  direct_conversations: [],
  messages: [],
};

let activeProfile = buyerProfile;
let messageSeq = 0;

function matchesOrExpression(row, expr) {
  const raw = String(expr || '');
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of raw) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);

  const evalAtom = (atom) => {
    const [col, op, val] = atom.split('.');
    if (op === 'eq') return row[col] === val;
    if (op === 'is') return val === 'null' ? row[col] == null : row[col] === val;
    return true;
  };

  return parts.some((part) => {
    if (part.startsWith('and(') && part.endsWith(')')) {
      return part.slice(4, -1).split(',').every(evalAtom);
    }
    return evalAtom(part);
  });
}

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let orderColumn = null;
  let orderAsc = true;
  let limitCount = null;

  const applyFilters = (rows) => {
    let result = rows.filter((row) => filters.every((fn) => fn(row)));
    if (orderColumn) {
      result = [...result].sort((a, b) => {
        const av = a[orderColumn] ?? '';
        const bv = b[orderColumn] ?? '';
        return orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
      });
    } else {
      result = [...result];
    }
    if (limitCount != null) result = result.slice(0, limitCount);
    return result;
  };

  const chain = {
    select() {
      if (operation !== 'insert') operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    lt(column, value) {
      filters.push((row) => String(row[column] ?? '') < String(value));
      return chain;
    },
    in(column, values) {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    or(expr) {
      filters.push((row) => matchesOrExpression(row, expr));
      return chain;
    },
    order(column, { ascending = true } = {}) {
      orderColumn = column;
      orderAsc = ascending;
      return chain;
    },
    limit(count) {
      limitCount = count;
      return chain;
    },
    single() {
      if (operation === 'insert' && table === 'messages') {
        messageSeq += 1;
        const saved = {
          id: `80000000-0000-4000-8000-00000000000${messageSeq}`,
          order_id: null,
          read: false,
          edited: false,
          deleted: false,
          created_at: new Date(Date.parse('2026-12-03T09:00:00.000Z') + messageSeq * 60000).toISOString(),
          ...insertPayload,
        };
        db.messages.push(saved);
        return Promise.resolve({ data: saved, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'ensure_direct_conversation') {
    let conv = db.direct_conversations.find(
      (c) => c.participant_one_id === args.user_a && c.participant_two_id === args.user_b,
    );
    if (!conv) {
      conv = {
        id: CONVERSATION_ID,
        participant_one_id: args.user_a,
        participant_two_id: args.user_b,
      };
      db.direct_conversations.push(conv);
    }
    return { data: conv.id, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
  },
}));
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async () => ({})),
}));
vi.mock('../../backend/src/lib/messageTts.js', () => ({
  synthesizeSpeechBuffer: vi.fn(),
}));
vi.mock('../../backend/src/lib/messageTranslate.js', () => ({
  translateChatMessage: vi.fn(),
}));

const {
  listMessages: listMessagesController,
  listDirectThreads: listDirectThreadsController,
  sendMessage: sendMessageController,
} = await import('../../backend/src/controllers/messages.controller.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler({ profile: activeProfile, body, params, query }, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    get: vi.fn((path) => {
      if (path === '/messages/direct-threads') {
        return invokeController(listDirectThreadsController);
      }
      if (path.startsWith('/messages?')) {
        const [, qs] = path.split('?');
        const query = Object.fromEntries(new URLSearchParams(qs || ''));
        return invokeController(listMessagesController, { query });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
    post: vi.fn((path, body) => {
      if (path === '/messages') return invokeController(sendMessageController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
  },
}));

const {
  getDirectMessages,
  sendDirectMessage,
  getDirectThreads,
} = await import('../../src/services/messageService.js');

describe('INT-015 – Send and Receive Messages', () => {
  beforeEach(() => {
    db.products = [{
      id: PRODUCT_ID,
      farmer_id: FARMER_ID,
      name: 'Organic Tomatoes',
      category: 'Vegetables',
      price: 75,
      quantity: 20,
      unit: 'kg',
      image_url: 'https://storage.harvestlink.test/products/tomatoes.jpg',
      status: 'active',
      price_review: null,
      expiration_date: '2027-06-30',
    }];
    db.orders = [];
    db.direct_conversations = [];
    db.messages = [];
    messageSeq = 0;
    activeProfile = buyerProfile;
    mockRpc.mockClear();
  });

  it('Delivers buyer inquiry and farmer reply to the same conversation and correct recipients', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // Buyer sends a product inquiry to Farmer.
      activeProfile = buyerProfile;
      const inquiry = await sendDirectMessage(
        FARMER_ID,
        'Hello, are the organic tomatoes freshly harvested for tomorrow morning pickup?',
        { productContext: { productId: PRODUCT_ID } },
      );

      expect(inquiry.conversationId).toBe(CONVERSATION_ID);
      expect(inquiry.senderId).toBe(BUYER_ID);
      expect(inquiry.recipientId).toBe(FARMER_ID);
      expect(inquiry.productContext?.productId).toBe(PRODUCT_ID);

      // Farmer opens direct threads and message list to view the inquiry.
      activeProfile = farmerProfile;
      const farmerThreads = await getDirectThreads();
      expect(farmerThreads).toHaveLength(1);
      expect(farmerThreads[0].otherUserId).toBe(BUYER_ID);
      expect(farmerThreads[0].conversationId).toBe(CONVERSATION_ID);
      expect(farmerThreads[0].unreadCount).toBe(1);
      expect(farmerThreads[0].lastMessage.id).toBe(inquiry.id);

      const farmerInbox = await getDirectMessages(BUYER_ID);
      expect(farmerInbox.conversationId).toBe(CONVERSATION_ID);
      expect(farmerInbox.messages).toHaveLength(1);
      expect(farmerInbox.messages[0].text).toBe(inquiry.text);

      // Farmer replies to Buyer in the same conversation.
      const reply = await sendDirectMessage(
        BUYER_ID,
        'Yes! Harvested this morning and ready for 8 AM pickup.',
      );
      expect(reply.conversationId).toBe(CONVERSATION_ID);
      expect(reply.senderId).toBe(FARMER_ID);
      expect(reply.recipientId).toBe(BUYER_ID);

      // Buyer retrieves direct threads and conversation messages.
      activeProfile = buyerProfile;
      const buyerThreads = await getDirectThreads();
      expect(buyerThreads).toHaveLength(1);
      expect(buyerThreads[0].otherUserId).toBe(FARMER_ID);
      expect(buyerThreads[0].conversationId).toBe(CONVERSATION_ID);
      expect(buyerThreads[0].lastMessage.id).toBe(reply.id);

      const buyerInbox = await getDirectMessages(FARMER_ID);
      expect(buyerInbox.conversationId).toBe(CONVERSATION_ID);
      expect(buyerInbox.messages).toHaveLength(2);
      expect(buyerInbox.messages[0].id).toBe(inquiry.id);
      expect(buyerInbox.messages[0].senderId).toBe(BUYER_ID);
      expect(buyerInbox.messages[0].recipientId).toBe(FARMER_ID);
      expect(buyerInbox.messages[1].id).toBe(reply.id);
      expect(buyerInbox.messages[1].senderId).toBe(FARMER_ID);
      expect(buyerInbox.messages[1].recipientId).toBe(BUYER_ID);

      actualResult = `Buyer inquiry (${inquiry.id}) reached Farmer thread/inbox in conversation ${CONVERSATION_ID} (sender=${inquiry.senderId} -> recipient=${inquiry.recipientId}); Farmer reply (${reply.id}) reached Buyer in the same conversation (sender=${reply.senderId} -> recipient=${reply.recipientId}), with ${buyerInbox.messages.length} ordered messages verified.`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Jeyward Orias',
        'Module Name: Farmer–Buyer Integration',
        'Unit Name: Send and Receive Messages',
        'Test Case ID: INT-015',
        'Test Case Description: Buyer sends an inquiry to farmer; farmer replies.',
        'Expected Result: Both messages reach the correct conversation and recipients.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
