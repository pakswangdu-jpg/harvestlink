import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000034';
const BUYER_ID = '20000000-0000-4000-8000-000000000034';
const STAKEHOLDER_ID = '30000000-0000-4000-8000-000000000034';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Juan Dela Cruz',
  farm_name: 'Mandaue Highland Farm',
  verification_status: 'verified',
  account_status: 'active',
};

const buyerProfile = {
  id: BUYER_ID,
  role: 'buyer',
  name: 'Maria Santos',
  verification_status: 'verified',
  account_status: 'active',
};

const stakeholderProfile = {
  id: STAKEHOLDER_ID,
  role: 'stakeholder',
  name: 'Elena Reyes',
  organization_name: 'Cebu Relief Cooperative',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  profiles: [farmerProfile, buyerProfile, stakeholderProfile],
  direct_conversations: [],
  messages: [],
};

let activeProfile = farmerProfile;
let msgSeq = 0;
let convSeq = 0;
const notifications = [];

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let orderBy = null;
  let limitCount = null;

  const applyFilters = (rows) => {
    let result = rows.filter((row) => filters.every((fn) => fn(row)));
    if (orderBy) {
      const { column, ascending } = orderBy;
      result = [...result].sort((a, b) => {
        const av = a[column] ?? '';
        const bv = b[column] ?? '';
        return ascending ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
      });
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
      filters.push((row) => String(row[column]) < String(value));
      return chain;
    },
    order(column, { ascending = true } = {}) {
      orderBy = { column, ascending };
      return chain;
    },
    limit(count) {
      limitCount = count;
      return chain;
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      if (operation === 'insert' && table === 'messages') {
        msgSeq += 1;
        const saved = {
          id: `msg-034-${msgSeq}`,
          read: false,
          edited: false,
          deleted: false,
          created_at: new Date(Date.UTC(2026, 11, 3, 8, 0, msgSeq)).toISOString(),
          ...insertPayload,
        };
        db.messages.push(saved);
        return Promise.resolve({ data: { ...saved }, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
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
    const existing = db.direct_conversations.find(
      (c) => c.participant_one_id === args.user_a && c.participant_two_id === args.user_b,
    );
    if (existing) return { data: existing.id, error: null };
    convSeq += 1;
    const conv = {
      id: `conv-034-${convSeq}`,
      participant_one_id: args.user_a,
      participant_two_id: args.user_b,
    };
    db.direct_conversations.push(conv);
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
  createNotification: vi.fn(async (payload) => {
    notifications.push(payload);
    return true;
  }),
}));

const {
  sendMessage: sendMessageController,
  listMessages: listMessagesController,
  translateMessageText: translateMessageTextController,
} = await import('../../backend/src/controllers/messages.controller.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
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
    post: vi.fn((path, body) => {
      if (path === '/messages') return invokeController(sendMessageController, { body });
      if (path === '/messages/translate') return invokeController(translateMessageTextController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      if (path.startsWith('/messages?')) {
        const query = Object.fromEntries(new URLSearchParams(path.slice('/messages?'.length)).entries());
        return invokeController(listMessagesController, { query });
      }
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const {
  sendDirectMessage,
  getDirectMessages,
  translateMessageViaApi,
} = await import('../../src/services/messageService.js');

const MOCK_TRANSLATIONS = {
  'en::Maayong buntag, presko ang kamatis karon.': {
    translated: 'Good morning, the tomatoes are fresh today.',
    detected: 'ceb',
  },
  'ceb::Magandang umaga, kukuha ako ng limang kilo.': {
    translated: 'Maayong buntag, mokuha ko og lima ka kilo.',
    detected: 'tl',
  },
  'en::Naa mi sobra nga repolyo para sa donasyon.': {
    translated: 'We have surplus cabbage available for donation.',
    detected: 'ceb',
  },
  'ceb::Thank you, we can pick up the cabbage tomorrow.': {
    translated: 'Salamat, makakuha mi sa repolyo ugma.',
    detected: 'en',
  },
};

describe('INT-034 – Message Translation', () => {
  let fetchSpy;

  beforeEach(() => {
    db.direct_conversations = [];
    db.messages = [];
    notifications.length = 0;
    msgSeq = 0;
    convSeq = 0;
    activeProfile = farmerProfile;
    mockRpc.mockClear();

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const parsed = new URL(String(url));
      const q = parsed.searchParams.get('q') || '';
      const tl = parsed.searchParams.get('tl') || '';
      const match = MOCK_TRANSLATIONS[`${tl}::${q}`];
      if (!match) {
        return { ok: false, status: 404, json: async () => null };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [[[match.translated, q, null, null, 1]], null, match.detected],
      };
    });
  });

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it('Exchanges messages between farmer, buyer, and stakeholder and translates them via mocked translation provider responses', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      // Farmer <-> Buyer conversation
      activeProfile = farmerProfile;
      const farmerToBuyer = await sendDirectMessage(BUYER_ID, 'Maayong buntag, presko ang kamatis karon.');

      activeProfile = buyerProfile;
      const buyerToFarmer = await sendDirectMessage(FARMER_ID, 'Magandang umaga, kukuha ako ng limang kilo.');

      // Farmer <-> Stakeholder conversation
      activeProfile = farmerProfile;
      const farmerToStakeholder = await sendDirectMessage(STAKEHOLDER_ID, 'Naa mi sobra nga repolyo para sa donasyon.');

      activeProfile = stakeholderProfile;
      const stakeholderToFarmer = await sendDirectMessage(FARMER_ID, 'Thank you, we can pick up the cabbage tomorrow.');

      // Verify messages reach the exact recipients without cross-thread leakage
      activeProfile = buyerProfile;
      const buyerThread = await getDirectMessages(FARMER_ID);
      expect(buyerThread.messages).toHaveLength(2);
      expect(buyerThread.messages.map((m) => m.id)).toEqual([farmerToBuyer.id, buyerToFarmer.id]);
      expect(buyerThread.messages.some((m) => m.id === farmerToStakeholder.id)).toBe(false);

      activeProfile = stakeholderProfile;
      const stakeholderThread = await getDirectMessages(FARMER_ID);
      expect(stakeholderThread.messages).toHaveLength(2);
      expect(stakeholderThread.messages.map((m) => m.id)).toEqual([farmerToStakeholder.id, stakeholderToFarmer.id]);
      expect(stakeholderThread.conversationId).not.toBe(buyerThread.conversationId);

      // Translate messages and link translations to their corresponding message IDs
      const translationsByMessageId = new Map();

      const cases = [
        { viewer: buyerProfile, message: farmerToBuyer, targetLang: 'en', expectedSource: 'ceb' },
        { viewer: farmerProfile, message: buyerToFarmer, targetLang: 'ceb', expectedSource: 'tl' },
        { viewer: stakeholderProfile, message: farmerToStakeholder, targetLang: 'en', expectedSource: 'ceb' },
        { viewer: farmerProfile, message: stakeholderToFarmer, targetLang: 'ceb', expectedSource: 'en' },
      ];

      for (const item of cases) {
        activeProfile = item.viewer;
        const translated = await translateMessageViaApi(item.message.text, item.targetLang, 'auto');
        const expected = MOCK_TRANSLATIONS[`${item.targetLang}::${item.message.text}`];
        expect(translated.translated).toBe(expected.translated);
        expect(translated.detectedSourceLang).toBe(item.expectedSource);
        translationsByMessageId.set(item.message.id, {
          messageId: item.message.id,
          sourceText: item.message.text,
          targetLang: item.targetLang,
          detectedSourceLang: translated.detectedSourceLang,
          translatedText: translated.translated,
        });
      }

      // Verify all 4 translations are linked to their exact message IDs and original text is intact
      expect(translationsByMessageId.size).toBe(4);
      expect(translationsByMessageId.get(farmerToBuyer.id).translatedText).toBe('Good morning, the tomatoes are fresh today.');
      expect(translationsByMessageId.get(buyerToFarmer.id).translatedText).toBe('Maayong buntag, mokuha ko og lima ka kilo.');
      expect(translationsByMessageId.get(farmerToStakeholder.id).translatedText).toBe('We have surplus cabbage available for donation.');
      expect(translationsByMessageId.get(stakeholderToFarmer.id).translatedText).toBe('Salamat, makakuha mi sa repolyo ugma.');
      expect(fetchSpy).toHaveBeenCalledTimes(4);

      actualResult = `Delivered 4 messages across 2 isolated threads (${buyerThread.conversationId}, ${stakeholderThread.conversationId}) and linked 4 translations (ceb->en, tl->ceb, ceb->en, en->ceb) to their exact message IDs (external translation provider HTTP responses were mocked).`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Jan Raymund Bugtai',
        'Module Name: Shared System Integration',
        'Unit Name: Message Translation',
        'Test Case ID: INT-034',
        'Test Case Description: Farmer exchanges and translates messages with buyer and stakeholder.',
        'Expected Result: Messages reach the correct recipients and translated content is correctly handled according to supported translation responses.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});
